import assert from "node:assert/strict";
import { test } from "node:test";
import { settleRequest, type Why } from "../../../src/contracts/agent.ts";
import { commentOf } from "../../../src/contracts/comment.ts";
import { Desk, no, refused, TEXT } from "./desk.ts";

test("after a crash only a proven complete answer ends the request as answered", { tags: ["agent.progress", "agent.once"] }, async () => {
  const states = new Set<string>();
  for (let left = 0; left < 40; left++) {
    const desk = await new Desk().open(), question = await desk.question(), gate = Promise.withResolvers<void>();
    desk.program.work = async handoff => { const draft = desk.begin(handoff); draft.say(TEXT); await gate.promise; return desk.end(draft); };
    const sent = await desk.ask(question);
    desk.device.fuse.left = left;
    gate.resolve();
    await desk.pass();
    if (!desk.device.fuse.dead) break;
    desk.device.cut("power");
    await desk.open();
    const [answer] = desk.by(TEXT), row = desk.row(sent.ask.request);
    const placed = desk.became(sent);
    if (answer) assert.equal(placed?.state, "placed", `after ${left}`);
    assert.equal(row?.state, answer && placed?.whole ? "answered" : "failed", `after ${left}`);
    assert.equal(row?.answer ?? null, answer?.comment ?? null);
    states.add(row!.state);
  }
  assert.deepEqual([...states].sort(), ["answered", "failed"]);
});

test("the person's own placing answers a failed request, and leaves a stopped one stopped", { tags: ["agent.progress", "agent.stop"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  desk.gate.may = no;
  const sent = await desk.ask(question);
  desk.gate.may = () => ({ yes: true });
  const answer = await desk.place(sent, (await desk.look(sent)).seen!);
  assert.deepEqual([desk.state(sent), desk.row(sent.ask.request)?.answer], [["answered", null], answer]);
  const other = await new Desk().open(), gate = Promise.withResolvers<Why | null>();
  other.program.work = handoff => { other.begin(handoff).say("Twelve la"); return gate.promise; };
  const stopped = await other.ask(await other.question());
  other.gate.may = no;
  await other.soon(other.port().stop(stopped.ask.request));
  await other.pass();
  other.gate.may = () => ({ yes: true });
  await other.place(stopped, (await other.look(stopped)).seen!);
  assert.deepEqual([other.by("Twelve la").length, other.state(stopped)[0]], [1, "stopped"]);
});

test("nobody else can mark a request as answered", { tags: ["agent.progress"] }, async () => {
  const desk = await new Desk().open(), question = await desk.question();
  desk.gate.may = no;
  const sent = await desk.ask(question), { request } = sent.ask;
  desk.gate.may = () => ({ yes: true });
  const input = { request, answer: commentOf(`${request}/reply`) };
  await assert.rejects(desk.soon(desk.orbit.me.call(settleRequest, input, { press: desk.orbit.press() })), refused("over"));
  for (const caller of [desk.orbit.as({ person: "ada" }, "automatic"), desk.orbit.as({ person: "ada", agent: { id: "other" } }, "tool")])
    await assert.rejects(desk.soon(caller.call(settleRequest, input)), refused("person-only"));
  assert.equal(desk.state(sent)[0], "failed");
});
