import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN, moveRequest, requestsBy, settleRequest } from "../../../src/contracts/agent.ts";
import { dropAnswer } from "../../../src/contracts/answer.ts";
import { Lab } from "../alphaino/lab.ts";
import { Desk, no, TEXT } from "./desk.ts";

test("one Send runs once as the named agent and an outside caller cannot settle the live request", {
  tags: ["agent.request", "agent.progress", "alphaino.program"],
}, async t => {
  const lab = await new Lab().open();
  t.after(async () => { await lab.device.close(); lab.workers.dispose(); });
  const sent = lab.on(await lab.question()), { request } = sent.ask;
  let presses = 0;
  const port = requestsBy(lab.orbit.me, () => { presses++; return lab.orbit.press(); });
  const shown = await lab.soon(port.offer(sent));
  if (!("offer" in shown)) throw new Error(shown.cannot);
  ok("model" in shown.offer, "a local Send shows the model that will answer");
  equal(lab.door.sent.length, 0);
  lab.door.play = () => {};
  equal(await lab.soon(port.create(sent, shown.seal)), null);
  await lab.until("the request leaves", () => lab.door.sent.length > 0);
  const run = lab.row(request)!.run!;
  const entered = lab.orbit.me;
  await rejects(lab.soon(entered.call(moveRequest, { request, run, to: "failed", why: "model", answer: null, unread: 0 }, { press: lab.orbit.press() })), { code: "over" });
  await rejects(lab.soon(entered.call(settleRequest, { request, answer: null }, { press: lab.orbit.press() })), { code: "over" });
  equal(lab.row(request)?.state, "working");
  const response = lab.door.sent[0]!;
  response.say("Nine.");
  response.end();
  await lab.ends(sent);
  equal(await lab.soon(port.create(sent, shown.seal)), null);
  deepStrictEqual([presses, lab.door.sent.length, lab.row(request)?.state], [1, 1, "answered"]);
  deepStrictEqual(lab.said().map(({ by, text }) => [by.id, by.model, by.session, text]), [[BUILT_IN, shown.offer.model, run, "Nine."]]);
});

test("another person cannot discard an unwritten answer kept by the device owner", {
  tags: ["agent.answer-in-note"],
}, async t => {
  const desk = await new Desk().open();
  t.after(() => desk.device.close());
  const question = await desk.question();
  desk.gate.may = no;
  const sent = await desk.ask(question);
  desk.gate.may = () => ({ yes: true });
  const other = desk.orbit.as({ person: "ben" }, "window");
  const pending = desk.kept(sent)!;
  equal(pending.text, TEXT);
  const [removal] = await Promise.allSettled([
    desk.soon(other.call(dropAnswer, { request: sent.ask.request }, { expect: pending.$.revision })),
  ]);
  const after = desk.became(sent);
  deepStrictEqual([removal!.status, after?.state, after?.text], ["rejected", "kept", TEXT]);
});
