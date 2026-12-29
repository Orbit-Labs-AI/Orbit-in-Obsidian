import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { keptWhys } from "../../../src/contracts/answer.ts";
import { commentModule, comments } from "../../../src/contracts/comment.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { updateSettings } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device } from "../../kit/world/world.ts";
import { aboutLine, NOTE, NOW, parts } from "../alphaino/harbour.ts";
import { Lab } from "../alphaino/lab.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { Desk, SECRET } from "./desk.ts";
import { taskModules } from "../task/fixture.ts";

async function teamLab(t: TestContext, withNotes = false): Promise<Lab & { readonly notes: MemoryPages }> {
  const notes = new MemoryPages();
  notes.files.set(NOTE, NOW);
  const lab = new Lab(withNotes ? { notes, more: [...parts, { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }] } : {});
  const setup = lab.device.setup.bind(lab.device), host = lab.device.host.bind(lab.device);
  lab.device.setup = () => ({ ...setup(), workspace: { kind: "team", name: "Harbour" } });
  lab.device.host = () => ({ ...host(), privacy: { tell: () => {} } });
  await lab.open();
  t.after(async () => { await lab.device.close(); lab.workers.dispose(); });
  if (withNotes) {
    for (const id of ["guard", "document"]) await lab.soon(lab.orbit.part(id).start());
    await lab.soon(lab.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  }
  return Object.assign(lab, { notes });
}

class Member extends Device {
  override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Harbour" } }; }
  override host() { return { ...super.host(), privacy: { tell: () => {} } }; }
}

async function member(lab: Lab, person: string): Promise<Device> {
  const other = new Member(lab.world, [
    ...taskModules,
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" as const }) }) },
  ], person);
  await other.open();
  await lab.world.finish(other.orbit.part("comment").start());
  return other;
}

function sync(lab: Lab, ...devices: Device[]): Promise<void> {
  return (async () => {
    const hub = new Hub(lab.world);
    for (let round = 0; round < 2; round++) for (const device of devices) {
      await lab.world.finish(hub.meet(device, "git"));
      await lab.pass(20);
    }
  })();
}

async function partial(lab: Lab, words: string) {
  await lab.until("the request reaches the provider", () => lab.door.sent.length === 1);
  let shown = "";
  const stop = lab.answering.follow(lab.door.sent[0]!.answer.input.request, text => { shown = text ?? ""; });
  lab.door.sent[0]!.say(words);
  await lab.until("the partial words", () => shown.includes(words));
  stop();
}

const agentComments = (device: Device) => [...device.orbit.me.all(comments)].filter(one => one.$.made.by?.agent);

test("a stopped partial reply in a shared team thread stays with the asker and never reaches another member, also after restart", { tags: ["agent.stop", "alphaino.keep-unfinished", "agent.answer-in-note"] }, async t => {
  const lab = await teamLab(t), other = await member(lab, "bob");
  t.after(() => other.close());
  lab.door.play = () => {};
  const question = await lab.question();
  const request = await lab.ask(question);
  await partial(lab, "Twelve la");
  await lab.soon(lab.port().stop(request.ask.request));
  await lab.pass();
  assert.deepEqual([lab.state(request), lab.kept(request)?.state, lab.kept(request)?.whole, lab.kept(request)?.text], [["stopped", null], "kept", false, "Twelve la"]);
  assert.deepEqual([lab.said().length, ...agentComments(lab.device).map(one => one.said.text)], [0]);
  await sync(lab, lab.device, other);
  assert.ok([...other.orbit.me.all(comments)].some(one => one.comment === question), "the question is shared");
  assert.deepEqual(agentComments(other).map(one => one.said.text), []);
  await lab.again();
  await sync(lab, lab.device, other);
  assert.deepEqual([lab.kept(request)?.state, lab.kept(request)?.text], ["kept", "Twelve la"]);
  assert.deepEqual(agentComments(other).map(one => one.said.text), []);
});

test("a partial reply cut at its length in a shared team thread stays with the asker", { tags: ["model.longest-answer", "alphaino.keep-unfinished", "agent.answer-in-note"] }, async t => {
  const lab = await teamLab(t), other = await member(lab, "bob");
  t.after(() => other.close());
  lab.door.play = one => { one.say("Twelve la"); one.end("MAX_TOKENS"); };
  const question = await lab.question();
  const request = await lab.ask(question);
  await lab.until("the request ends", () => lab.row(request.ask.request)?.state !== "working");
  await lab.pass();
  assert.deepEqual([lab.state(request), lab.kept(request)?.state, lab.kept(request)?.whole, lab.kept(request)?.text], [["failed", "cut"], "kept", false, "Twelve la"]);
  await sync(lab, lab.device, other);
  assert.deepEqual(agentComments(lab.device).map(one => one.said.text), []);
  assert.deepEqual(agentComments(other).map(one => one.said.text), []);
  await lab.again();
  await sync(lab, lab.device, other);
  assert.deepEqual([lab.kept(request)?.state, lab.kept(request)?.text], ["kept", "Twelve la"]);
  assert.deepEqual(agentComments(other).map(one => one.said.text), []);
});

test("a stopped partial reply in a shared team note is not written into the note", { tags: ["agent.stop", "alphaino.keep-unfinished", "agent.answer-in-note"] }, async t => {
  const lab = await teamLab(t, true), other = await member(lab, "bob");
  t.after(() => other.close());
  lab.door.play = () => {};
  const { request } = await aboutLine(lab, "shared-note");
  await lab.send(request);
  await partial(lab, "Twelve la");
  await lab.soon(lab.port().stop(request.ask.request));
  await lab.pass();
  assert.equal(lab.notes.files.get(NOTE)!.includes("Twelve la"), false);
  assert.deepEqual([lab.state(request), lab.kept(request)?.state, lab.kept(request)?.whole, lab.kept(request)?.text], [["stopped", null], "kept", false, "Twelve la"]);
  await sync(lab, lab.device, other);
  assert.deepEqual(agentComments(other).map(one => one.said.text), []);
  await lab.again();
  await sync(lab, lab.device, other);
  assert.equal(lab.notes.files.get(NOTE)!.includes("Twelve la"), false);
  assert.deepEqual([lab.kept(request)?.state, lab.kept(request)?.text], ["kept", "Twelve la"]);
});

test("a partial answer that drew on something private is refused when it goes to a comment", { tags: ["agent.answer-in-note"] }, async () => {
  const desk = await new Desk({ hasSecret: true }).open(), question = await desk.question(), read = await desk.secret(), gate = Promise.withResolvers<void>();
  try {
    desk.program.work = async handoff => { const text = await read(handoff), draft = desk.begin(handoff); draft.say(text); await gate.promise; return desk.end(draft); };
    const sent = await desk.ask(question);
    await desk.soon(desk.port().stop(sent.ask.request));
    gate.resolve();
    await desk.pass();
    assert.deepEqual([desk.by(SECRET).length, desk.became(sent)?.state, desk.became(sent)?.whole, desk.became(sent)?.why, desk.became(sent)?.drew], [0, "kept", false, "private", true]);
    assert.equal(desk.kept(sent)?.says?.en.includes(keptWhys.private.en), true);
    assert.equal((await desk.look(sent)).text, SECRET);
  } finally { await desk.device.close(); }
});
