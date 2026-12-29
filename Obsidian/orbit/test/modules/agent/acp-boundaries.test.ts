import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test, { type TestContext } from "node:test";
import { stopRequest } from "../../../src/contracts/agent.ts";
import { connectProgram, listPrograms, maxMinutes, programPaths, scanPrograms } from "../../../src/contracts/crew.ts";
import { processes, type Processes } from "../../../src/contracts/services.ts";
import { offer, updateSettings } from "../../../src/kernel/index.ts";
import { DeviceAccess } from "../../../src/platform/services/access.ts";
import { aboutLine, NOTE, NOW, parts } from "../alphaino/harbour.ts";
import { Lab } from "../alphaino/lab.ts";
import { MemoryPages } from "../docmodel/pages.ts";

type Frame = { id?: string | number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown };
const configOptions = (currentValue: unknown) => [{
  id: "model", name: "Model", category: "model", type: "select", currentValue,
  options: ["small", "large"].map(value => ({ value, name: value })),
}];

function peer(sessionId: string, signal: AbortSignal) {
  const out = new PassThrough(), end = Promise.withResolvers<number>(), received: Frame[] = [];
  const send = (frame: Frame) => {
    if (!out.writableEnded) out.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
  };
  const finish = (code: number) => { out.end(); end.resolve(code); };
  const prompts = () => received.filter(frame => frame.method === "session/prompt");
  const chunk = (text: string, session = sessionId) => send({ method: "session/update", params: {
    sessionId: session, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
  } });
  const done = (stopReason = "end_turn") => send({ id: prompts()[0]!.id!, result: { stopReason } });
  const late = () => { if (prompts().length) { chunk("late success"); done(); } };
  signal.addEventListener("abort", () => { late(); finish(1); }, { once: true });
  let pending = "";
  const handle = {
    out, ended: end.promise, folder: Promise.resolve("/synthetic/empty"),
    async closeInput() { finish(0); },
    async write(data: string | Uint8Array) {
      const lines = (pending + Buffer.from(data).toString()).split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        const frame: Frame = JSON.parse(line);
        received.push(frame);
        const id = frame.id!;
        if (frame.method === "initialize") send({ id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
        if (frame.method === "session/new") send({ id, result: { sessionId, configOptions: configOptions("small") } });
        if (frame.method === "session/set_config_option") send({ id, result: { configOptions: configOptions(frame.params?.value) } });
        if (frame.method === "session/cancel") late();
      }
    },
  };
  return { handle, signal, sessionId, received, prompts, send, chunk, done, finish };
}

async function computer(t: TestContext) {
  const notes = new MemoryPages(), peers: ReturnType<typeof peer>[] = [], access = new DeviceAccess();
  notes.files.set(NOTE, NOW);
  const lab = Object.assign(new Lab({ notes, more: parts }), { notes });
  const commands: string[] = [];
  const service: Processes = {
    async run({ program }) {
      commands.push(program);
      const agy = program === "agy" || program === "/synthetic/agy";
      return { program: agy ? "/synthetic/agy" : program, code: agy ? 0 : 1, out: Buffer.from(agy ? "1.6.5\n" : ""), err: "" };
    },
    open(command, signal) {
      commands.push(command.program);
      assert.equal(command.program, "/synthetic/agy");
      assert.equal(command.args[0], "acp");
      const wire = peer("session-" + peers.length, signal);
      peers.push(wire);
      return wire.handle;
    },
  };
  const setup = lab.device.setup.bind(lab.device);
  lab.device.setup = () => {
    const base = setup();
    return { ...base, services: [...base.services!, offer(processes, access.processes(service))] };
  };
  await lab.open();
  t.after(() => lab.device.close());
  access.attach(lab.orbit);
  const press = () => ({ press: lab.orbit.press() });
  const listed = async () => (await lab.soon(lab.orbit.me.call(listPrograms, {}))).out.programs.find(p => p.kind === "agy")!;
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "device", set: { [programPaths.id]: ["/synthetic/agy"] } }, press()));
  await lab.soon(lab.orbit.me.call(scanPrograms, {}, press()));
  const program = await listed();
  assert.equal(program.status, "ready", program.why?.en);
  assert.equal(program.bounds, "unbounded-own");
  await lab.soon(lab.orbit.me.call(connectProgram, { kind: "agy", notice: program.notice.id }, press()));
  async function question(key: string, asker = "ada", model?: string) {
    const { request } = await aboutLine(lab, key);
    return lab.request({ key, asker, words: "Check " + key, about: request.ask.about, answer: "below",
      to: [{ agent: { person: "ada", agent: "agy" }, wish: model ? { model, thinking: null } : null }] });
  }
  async function begin(key: string, model?: string) {
    const n = peers.length, sent = await lab.send(await question(key, "ada", model));
    await lab.until("one ACP prompt", () => !!peers[n]?.prompts().length);
    const wire = peers[n]!;
    assert.equal(wire.prompts()[0]!.params?.sessionId, wire.sessionId);
    assert.ok(JSON.stringify(wire.prompts()[0]!.params?.prompt).includes("Check " + key));
    async function ended() {
      await lab.ends(sent);
      await lab.pass();
      assert.equal(peers.length, n + 1);
      assert.equal(wire.prompts().length, 1);
      return lab.state(sent)[0];
    }
    async function noSuccess() {
      assert.notEqual(await ended(), "answered");
      assert.notEqual(lab.kept(sent)?.whole, true);
      assert.equal(notes.files.get(NOTE), NOW);
    }
    return { wire, sent, ended, noSuccess };
  }
  return { lab, commands, press, listed, question, begin };
}

test("Only the chosen run uses the model selected from the previous ACP session", async t => {
  const { lab, begin, listed } = await computer(t);
  const first = await begin("discover");
  first.wire.chunk("First answer");
  first.wire.done();
  assert.equal(await first.ended(), "answered");
  assert.ok((await listed()).models.some(one => one.model === "large"));
  const second = await begin("selected", "large");
  const choices = second.wire.received.filter(one => one.method === "session/set_config_option");
  assert.deepEqual(choices.map(one => [one.params?.sessionId, one.params?.configId, one.params?.value]), [[second.wire.sessionId, "model", "large"]]);
  second.wire.chunk("Second answer");
  second.wire.done();
  assert.equal(await second.ended(), "answered");
  const note = lab.notes.files.get(NOTE)!;
  for (const text of ["First answer", "Second answer"]) assert.equal(note.split(text).length, 2, note);
});

test("Another person cannot invoke the connected ACP program", async t => {
  const { lab, commands, question } = await computer(t);
  const scans = commands.length;
  const request = await question("visitor", "ben");
  const offer = await lab.soon(lab.port().offer(request));
  if (!("cannot" in offer)) await lab.soon(lab.port().create(request, offer.seal));
  await lab.pass();
  assert.deepEqual(commands.slice(scans), []);
});

test("An ACP permission request cannot grant file access, a change or a terminal", async t => {
  const { lab, begin } = await computer(t);
  const { wire, noSuccess } = await begin("permissions");
  const { sessionId } = wire, path = "/synthetic/private.md";
  wire.send({ id: "read", method: "fs/read_text_file", params: { sessionId, path } });
  wire.send({ id: "write", method: "fs/write_text_file", params: { sessionId, path, content: "replacement" } });
  wire.send({ id: "run", method: "terminal/create", params: { sessionId, command: "synthetic-tool" } });
  wire.send({ id: "ask", method: "session/request_permission", params: { sessionId,
    toolCall: { toolCallId: "edit", title: "Replace note", kind: "edit" },
    options: [{ optionId: "yes", name: "Allow once", kind: "allow_once" }],
  } });
  const reply = (id: string) => wire.received.find(one => one.id === id && !one.method);
  await lab.until("permission cancellation", () => !!reply("ask"));
  for (const id of ["read", "write", "run"]) assert.ok(reply(id)?.error, id);
  assert.deepEqual(reply("ask")?.result, { outcome: { outcome: "cancelled" } });
  wire.done("cancelled");
  await noSuccess();
});

test("A replay from a different ACP session and a repeated finish never enter the answer", async t => {
  const { lab, begin } = await computer(t);
  const { wire, ended } = await begin("replay");
  wire.chunk("Old private reply", "previous-session");
  wire.chunk("Fresh reply");
  wire.done();
  wire.done();
  assert.equal(await ended(), "answered");
  const note = lab.notes.files.get(NOTE)!;
  assert.ok(!note.includes("Old private reply"));
  assert.equal(note.split("Fresh reply").length, 2, note);
});

test("A cancelled prompt cannot publish its draft even if a stale success follows", async t => {
  const { begin } = await computer(t);
  const { wire, noSuccess } = await begin("cancelled");
  wire.chunk("Unfinished");
  wire.done("cancelled");
  wire.done();
  await noSuccess();
});

test("Stop wins over a final answer sent while the ACP peer is being closed", async t => {
  const { lab, begin, press } = await computer(t);
  const { wire, sent, noSuccess } = await begin("stop");
  wire.chunk("In progress");
  await lab.soon(lab.orbit.me.call(stopRequest, { request: sent.ask.request }, press()));
  await noSuccess();
  assert.equal(lab.state(sent)[0], "stopped");
  assert.ok(wire.signal.aborted || wire.handle.out.writableEnded);
});

test("Disconnect after a partial ACP answer never retries the prompt", async t => {
  const { begin } = await computer(t);
  const { wire, noSuccess } = await begin("offline");
  wire.chunk("Partial");
  wire.finish(1);
  await noSuccess();
});

test("The run deadline closes a silent ACP peer without publishing or resending", async t => {
  const { lab, begin, press } = await computer(t);
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "person", set: { [maxMinutes.id]: 1 } }, press()));
  const { wire, sent, noSuccess } = await begin("deadline");
  await lab.pass(61_000);
  await noSuccess();
  assert.equal(lab.state(sent)[1], "time");
  assert.ok(wire.signal.aborted || wire.handle.out.writableEnded);
});
