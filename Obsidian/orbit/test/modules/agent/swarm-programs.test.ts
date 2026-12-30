import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { BUILT_IN, purgeRequests, requests, requestsBy } from "../../../src/contracts/agent.ts";
import { createQuestion } from "../../../src/contracts/alphaino.ts";
import { answering, answers } from "../../../src/contracts/answer.ts";
import { comments, threads } from "../../../src/contracts/comment.ts";
import { atOnce, connectProgram, disconnectProgram, listParts, listPrograms, maxMinutes, programPaths, scanPrograms, startPart, stopPart, swarmParts, updatePart, type Assignment, type ProgramKind, type SwarmPartRow } from "../../../src/contracts/crew.ts";
import { processes } from "../../../src/contracts/services.ts";
import { plans, toolModule } from "../../../src/contracts/tool.ts";
import { digest, offer, Orbit, updateSettings, type Context, type Module, type Of, type Tx } from "../../../src/kernel/index.ts";
import { Swarm } from "../../../src/modules/agent/swarm.ts";
type UpdateInput = Of<typeof updatePart.input>;
import { createFakeProcesses } from "../../kit/services/processes.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { piece } from "../alphaino/door.ts";
import { folderFor, piOwner, selectPi } from "../../../src/modules/agent/pi-profile.ts";
import { NOTE, NOW, parts } from "../alphaino/harbour.ts";
import { Lab } from "../alphaino/lab.ts";
import { desk, gone, isAlive, ready, refusedAs } from "./program-lab.ts";

const BUOYS = "How many buoys float in the harbour? Answer with the number alone.";
const RINGS = "How many mooring rings lie on the quay?";
const toolPart: Module = { of: toolModule, load: () => import("../../../src/modules/tool/index.ts") };
const withTools = { more: [toolPart] };
const withPlans = <T extends Lab>(at: T): T => { at.orbit.me.live(plans, {}, () => undefined); return at; };

interface Seen { readonly kind: string; readonly pid?: number; readonly input?: string; readonly killed?: boolean }
const call = (key: string, prompt: string, agent: string) => ({ functionCall: { name: "swarm", args: { key, title: `Part ${key}`, prompt, agent } } });
const rowsOf = (at: Lab, root: string) => [...at.orbit.me.all(swarmParts)].filter(row => row.root === root).toSorted((a, b) => a.title.localeCompare(b.title));
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
async function until(at: Lab, what: string, is: () => boolean, ms = 8_000): Promise<void> {
  for (const end = Date.now() + ms; !is(); ) {
    if (Date.now() > end) throw new Error(`not in time: ${what}`);
    await at.world.run(at.world.now + 5);
    await wait(3);
  }
}
const press = (at: Lab) => ({ press: at.orbit.press() });
const started = (seen: readonly Seen[]) => seen.filter(one => one.pid !== undefined);
const inputs = (seen: readonly Seen[]): Record<string, string> => Object.fromEntries(seen.filter((one): one is Seen & { input: string } => one.input !== undefined).map(one => [one.kind, one.input]));
const askRoot = async (at: Lab, text = "How many labels?", key = "asked") => {
  const sent = at.on(await at.question(`@{AlphainO} ${text}`, key), key), port = requestsBy(at.orbit.me, () => at.orbit.press());
  const offered = await at.soon(port.offer(sent));
  if ("cannot" in offered) throw new Error(`cannot: ${offered.cannot}`);
  const refused = await at.soon(port.create(sent, offered.seal));
  if (refused !== null) throw new Error(`refused: ${refused}`);
  return sent;
};
async function reopen(at: Lab): Promise<void> {
  await at.device.close();
  let opened = false, failure: unknown;
  const opening = (async () => { at.orbit = await Orbit.open(at.device.host(), at.device.modules, at.device.setup()); await at.orbit.caughtUp(); })();
  opening.then(() => { opened = true; }, (error: unknown) => { failure = error; opened = true; });
  for (let i = 0; i < 4_000 && !opened; i++) { await at.world.run(at.world.now + 5); await new Promise(done => setImmediate(done)); }
  if (failure) throw failure;
  if (!opened) throw new Error("the device did not open again");
  for (const table of [answers, comments, threads, requests]) at.orbit.me.live(table, {}, () => undefined);
  at.orbit.me.items(answering, () => undefined);
  await at.pass(50);
}

const versions: Readonly<Record<ProgramKind, string>> = { claude: "2.1.358 (Claude Code)", codex: "codex-cli 0.180.0", agy: "1.6.5", pi: "1.12.0" };
const enc = new TextEncoder(), dec = new TextDecoder();
async function scripted(t: TestContext): Promise<{ at: Lab; seen: Seen[]; setComputer(flag: boolean): void; acts(act: string, answer?: string): void }> {
  const fake = createFakeProcesses({ signal: new AbortController().signal, maxConcurrent: 4 });
  const seen: Seen[] = [];
  let act = "", answer = "Seven buoys.";
  fake.setRun(async command => ({ code: 0, out: enc.encode(`${versions[command.program.split("/").at(-1) as ProgramKind]}\n`), err: "", program: command.program }));
  fake.setOpen((command, signal) => {
    const kind = command.program.split("/").at(-1)!, record = { kind, pid: seen.length + 1, input: "", killed: false };
    seen.push(record);
    const queue: Uint8Array[] = [], ended = Promise.withResolvers<number>();
    let wake: (() => void) | undefined, over = false;
    const say = (value: object): void => { queue.push(enc.encode(`${JSON.stringify(value)}\n`)); wake?.(); };
    const finish = (code: number): void => { over = true; ended.resolve(code); wake?.(); };
    signal.addEventListener("abort", () => { record.killed = true; finish(-1); }, { once: true });
    const out = (async function* () {
      for (;;) {
        while (queue.length) yield queue.shift()!;
        if (over) return;
        await new Promise<void>(done => { wake = done; });
        wake = undefined;
      }
    })();
    return {
      out, ended: ended.promise, err: Promise.resolve(""), folder: Promise.resolve("/program/folder"),
      async write(data) { record.input += typeof data === "string" ? data : dec.decode(data); },
      async closeInput() {
        say(kind === "claude" ? { type: "system", subtype: "init", session_id: "s", tools: [], mcp_servers: [] } : { type: "thread.started", thread_id: "t" });
        if (act === "hangs") return;
        if (kind === "claude") {
          say({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: answer.slice(0, 5) } } });
          say({ type: "result", subtype: "success", is_error: false, api_error_status: null, api_error: null, result: answer, total_cost_usd: 0.012, usage: { input_tokens: 120, output_tokens: 45, cache_read_input_tokens: 10 } });
        } else {
          say({ type: "item.completed", item: { id: "item_1", type: "agent_message", text: answer } });
          say({ type: "turn.completed", usage: { input_tokens: 120, output_tokens: 45, cached_input_tokens: 10 } });
        }
        finish(0);
      },
    };
  });
  const notes = new MemoryPages();
  notes.files.set(NOTE, NOW);
  const at = new Lab({ notes, more: [...parts, toolPart] }), setup = at.device.setup;
  let onComputer = true;
  at.device.setup = () => { const base = setup.call(at.device); return { ...base, services: [...base.services!, ...onComputer ? [offer(processes, fake.service)] : []] }; };
  await at.open();
  withPlans(at);
  t.after(async () => { await at.device.close(); await fake.dispose(); });
  await at.soon(at.orbit.me.call(updateSettings, { for: "device", set: { [programPaths.id]: ["/programs/claude", "/programs/codex"] } }, press(at)));
  await at.soon(at.orbit.me.call(scanPrograms, {}, press(at)));
  const { out } = await at.soon(at.orbit.me.call(listPrograms, {}));
  for (const kind of ["claude", "codex"] as const) await at.soon(at.orbit.me.call(connectProgram, { kind, notice: out.programs.find(one => one.kind === kind)!.notice.id }, press(at)));
  return { at, seen, setComputer(flag: boolean) { onComputer = flag; }, acts(next: string, text = "Seven buoys.") { act = next; answer = text; } };
}

test("a root hands two parts to Claude Code and Codex: each gets its brief alone, and their answers and costs are joined", { tags: ["agent.swarm", "agent.programs"] }, async t => {
  const at = withPlans(await ready(t, withTools));
  at.acts("", "Seven buoys.");
  let turns = 0;
  at.door.play = sent => {
    if (++turns === 1) { sent.bytes(piece([call("buoys", BUOYS, "claude"), call("rings", RINGS, "codex")])); return sent.end(); }
    sent.say("The parts answered.");
    sent.end();
  };
  const sent = await askRoot(at), root = sent.ask.request;
  await until(at, "the request is answered", () => at.state(sent)[0] === "answered");
  assert.deepEqual(at.state(sent), ["answered", null]);
  assert.deepEqual(rowsOf(at, root).map(row => [row.agent, row.state, row.why, row.result]), [["claude", "answered", null, "Seven buoys."], ["codex", "answered", null, "Seven buoys."]]);
  assert.deepEqual(inputs(at.seen()), { claude: BUOYS, codex: RINGS }, "a part gets its task, not the question of the root");
  for (const text of Object.values(inputs(at.seen()))) assert.doesNotMatch(text, /labels/);
  const answer = at.said().map(one => one.text).join("\n");
  assert.match(answer, /The parts answered\./);
  assert.match(answer, /Seven buoys\./);
  const { out } = await at.soon(at.orbit.me.call(listParts, { root }));
  assert.equal(out.active, 0);
  assert.ok(out.totalCost && out.totalCost.inputTokens > 0, "what the programs spent stands on the parts");
});

test("two parts run at once in two programs, and Stop ends each process", { tags: ["agent.swarm", "agent.programs", "agent.stop"] }, async t => {
  const at = withPlans(await ready(t, withTools));
  at.acts("hangs");
  let turns = 0;
  at.door.play = sent => {
    if (++turns === 1) { sent.bytes(piece([call("buoys", BUOYS, "claude"), call("rings", RINGS, "codex")])); return sent.end(); }
    sent.say("The parts were stopped.");
    sent.end();
  };
  const sent = await askRoot(at), root = sent.ask.request;
  await until(at, "both programs at work", () => started(at.seen()).length === 2 && Object.keys(inputs(at.seen())).length === 2 && rowsOf(at, root).every(row => row.state === "working"));
  assert.deepEqual(started(at.seen()).map(one => one.kind).toSorted(), ["claude", "codex"]);
  for (const one of started(at.seen())) assert.ok(isAlive(one.pid!));
  assert.deepEqual(inputs(at.seen()), { claude: BUOYS, codex: RINGS });
  for (const row of rowsOf(at, root)) await at.real(at.orbit.me.call(stopPart, { part: row.part }, press(at)));
  for (const one of started(at.seen())) assert.ok(await gone(one.pid!), "Stop kills the process of the part");
  assert.ok(rowsOf(at, root).every(row => row.state === "stopped"));
  await at.ends(sent, 15_000);
  assert.deepEqual(at.state(sent), ["answered", null]);
});

test("a part that failed says why: signed out, over its limit", { tags: ["agent.swarm", "agent.programs", "agent.progress"] }, async t => {
  const at = withPlans(await ready(t, withTools));
  for (const [act, kind, why] of [["signed-out", "claude", "signed-out"], ["busy", "codex", "rate-limit"]] as const) {
    at.acts(act);
    let turns = 0;
    at.door.play = sent => {
      if (++turns === 1) { sent.bytes(piece([call(act, "Count the buoys.", kind)])); return sent.end(); }
      sent.say("It didn't work.");
      sent.end();
    };
    const sent = await askRoot(at, "Count the buoys.", act), root = sent.ask.request;
    await until(at, `the part of ${act}`, () => rowsOf(at, root).some(row => row.state === "failed"));
    assert.deepEqual(rowsOf(at, root).map(row => [row.agent, row.state, row.why]), [[kind, "failed", why]], act);
    await at.ends(sent, 15_000);
    assert.deepEqual(at.state(sent), ["answered", null]);
  }
});

test("after a restart the waiting part goes on, the working one is closed as interrupted, and a new root runs beside it under one limit of four", { tags: ["agent.swarm", "agent.programs", "agent.limits"] }, async t => {
  const { at, seen, acts } = await scripted(t);
  acts("hangs");
  await at.soon(at.orbit.me.call(updateSettings, { for: "device", set: { [atOnce.id]: 1 } }, press(at)));
  const turns = new Map<string, number>();
  at.door.play = sent => {
    const who = /masts/.test(sent.event.body) ? "second" : "first", n = (turns.get(who) ?? 0) + 1;
    turns.set(who, n);
    if (who === "first") sent.bytes(n === 1 ? piece([call("one", BUOYS, "claude"), call("two", RINGS, "codex")]) : piece([{ text: "First done." }]));
    else sent.bytes(n === 1 ? piece(["a", "b", "c", "d", "e"].map(key => call(key, `Count the gulls of ${key}.`, "claude"))) : piece([{ text: "Second done." }]));
    sent.end();
  };
  const first = await askRoot(at, "Count the buoys and the rings", "first"), root = first.ask.request;
  await until(at, "one part at work and one waiting", () => { const rows = rowsOf(at, root); return seen.length === 1 && rows.length === 2 && rows.some(row => row.state === "working") && rows.some(row => row.state === "waiting"); });
  assert.deepEqual(seen.map(one => one.kind), ["claude"]);
  assert.deepEqual(at.state(first), ["working", null]);

  await reopen(at);
  await until(at, "the waiting part goes on", () => seen.filter(one => one.kind === "codex").length === 1 && rowsOf(at, root).some(row => row.title === "Part two" && row.state === "working"));
  assert.deepEqual(rowsOf(at, root).map(row => [row.title, row.state, row.why]), [["Part one", "failed", "interrupted"], ["Part two", "working", null]]);
  assert.deepEqual(at.state(first), ["failed", "interrupted"]);
  assert.deepEqual(seen.map(one => one.kind), ["claude", "codex"], "the part that was at work is not started again");
  assert.equal(seen.find(one => one.kind === "codex")!.input, RINGS, "the part that went on keeps its question");

  await at.soon(at.orbit.me.call(updateSettings, { for: "device", set: { [atOnce.id]: 4 } }, press(at)));
  const second = await askRoot(at, "Count the masts", "second"), other = second.ask.request;
  await until(at, "four parts at work on the computer", () => [...rowsOf(at, root), ...rowsOf(at, other)].filter(row => row.state === "working").length === 4);
  await at.pass(1_000);
  assert.deepEqual(rowsOf(at, other).map(row => row.state).toSorted(), ["waiting", "waiting", "working", "working", "working"]);
  assert.equal(seen.filter(one => one.kind === "claude").length, 4, "three parts of the new root, beside the one that went on");

  await at.soon(requestsBy(at.orbit.me, () => at.orbit.press()).stop(other));
  assert.ok(rowsOf(at, other).every(row => row.state === "stopped"), "the parts of a stopped root end with it");
  assert.deepEqual(rowsOf(at, root).map(row => [row.title, row.state]), [["Part one", "failed"], ["Part two", "working"]], "the other root is not disturbed");
  assert.equal(seen.find(one => one.kind === "codex")!.killed, false);
  await at.soon(at.orbit.me.call(stopPart, { part: rowsOf(at, root).find(row => row.title === "Part two")!.part }, press(at)));
  assert.equal(seen.find(one => one.kind === "codex")!.killed, true, "Stop ends the process of a part that went on");
});

test("only the person and the run of the root may read its parts or stop one", { tags: ["agent.swarm", "agent.stop"] }, async t => {
  const at = withPlans(await ready(t, withTools));
  at.acts("hangs");
  let turns = 0;
  at.door.play = sent => {
    if (++turns === 1) { sent.bytes(piece([call("buoys", BUOYS, "claude")])); return sent.end(); }
    sent.say("The part was stopped.");
    sent.end();
  };
  const sent = await askRoot(at), root = sent.ask.request;
  await until(at, "the part at work", () => started(at.seen()).length === 1 && rowsOf(at, root).some(row => row.state === "working"));
  const [row] = rowsOf(at, root);
  for (const agent of [{ id: BUILT_IN, session: "run:another" }, { id: "claude", session: "run:outside" }]) {
    const other = at.orbit.as({ person: at.orbit.person, agent }, "agent");
    await assert.rejects(at.soon(other.call(listParts, { root })), refusedAs("not-trusted"), agent.id);
    await assert.rejects(at.soon(other.call(stopPart, { part: row!.part })), refusedAs("not-trusted"), agent.id);
  }
  assert.equal((await at.soon(at.orbit.me.call(listParts, { root }))).out.parts.length, 1);
  await at.real(at.orbit.me.call(stopPart, { part: row!.part }, press(at)));
  await at.ends(sent, 15_000);
});

test("a place that others read refuses the programs that follow their own permissions; a secret, a missing model and a program that isn't connected are refused", { tags: ["agent.swarm", "agent.programs"] }, async t => {
  const at = withPlans(await desk(t, { isTeam: true, ...withTools }));
  await at.install("claude", "codex", "agy");
  await at.check();
  await at.connect("claude", "codex", "agy");
  at.acts("hangs");
  at.door.play = () => undefined;
  const sent = await askRoot(at), root = sent.ask.request;
  await at.until("the model is asked", () => at.door.opened.length > 0);
  const start = (input: Partial<Assignment>) => at.soon(at.orbit.me.call(startPart, {
    root, parent: root, agent: input.agent ?? "claude", title: input.title ?? "A part", prompt: input.prompt ?? "Count the buoys.", ...input.model !== undefined && { model: input.model },
  })).then(({ out }) => out);
  await assert.rejects(start({ agent: "agy" }), refusedAs("unbounded"));
  await assert.rejects(start({ agent: "codex" }), refusedAs("unbounded"));
  await assert.rejects(start({ agent: "claude", prompt: "Sign in with sk-ant-api03-abcdefghijklmnop1234 and count." }), refusedAs("secret"));
  await assert.rejects(start({ agent: "claude", model: "nope" }), refusedAs("model"));
  await assert.rejects(start({ agent: "pi" }), refusedAs("not-connected"));
  await assert.rejects(start({ agent: "gemini" }), refusedAs("program-missing"));
  const own = await start({ agent: "claude" });
  await until(at, "the part of a program that only reads is at work", () => started(at.seen()).length === 1 && at.orbit.me.get(swarmParts, own.part)?.state === "working");
  await at.soon(at.port().stop(root));
  await at.ends(sent, 15_000);
});

test("a part that goes on after a restart is closed as time when it takes longer than the longest run, and its process ends", { tags: ["agent.swarm", "agent.programs", "agent.limits"] }, async t => {
  const { at, seen, acts } = await scripted(t);
  acts("hangs");
  await at.soon(at.orbit.me.call(updateSettings, { for: "device", set: { [atOnce.id]: 1 } }, press(at)));
  await at.soon(at.orbit.me.call(updateSettings, { for: "person", set: { [maxMinutes.id]: 5 } }, press(at)));
  let turns = 0;
  at.door.play = sent => {
    if (++turns === 1) { sent.bytes(piece([call("one", BUOYS, "claude"), call("two", RINGS, "codex")])); return sent.end(); }
    sent.say("It took too long.");
    sent.end();
  };
  const sent = await askRoot(at, "Count the buoys and the rings", "slow"), root = sent.ask.request;
  await until(at, "one part at work and one waiting", () => { const rows = rowsOf(at, root); return seen.length === 1 && rows.length === 2 && rows.some(row => row.state === "working") && rows.some(row => row.state === "waiting"); });
  await reopen(at);
  await until(at, "the waiting part goes on", () => seen.filter(one => one.kind === "codex").length === 1 && rowsOf(at, root).some(row => row.title === "Part two" && row.state === "working"));
  const resumed = seen.find(one => one.kind === "codex")!;
  await at.pass(4 * 60_000);
  assert.equal(resumed.killed, false);
  await at.pass(61_000);
  await until(at, "the part ended", () => rowsOf(at, root).some(row => row.title === "Part two" && row.state === "failed"));
  assert.deepEqual(rowsOf(at, root).map(row => [row.title, row.state, row.why]), [["Part one", "failed", "interrupted"], ["Part two", "failed", "time"]]);
  assert.equal(resumed.killed, true);
});

test("a run that has read a private chat turn hands out a part, and the part answers", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const at = withPlans(await new Lab({ more: [toolPart] }).open());
  t.after(() => at.device.close());
  let turns = 0, partRan = false;
  at.door.play = sent => {
    if (sent.answer !== at.door.opened[0]) { partRan = true; sent.say("Part."); return sent.end(); }
    if (++turns === 1) { sent.bytes(piece([{ functionCall: { name: "swarm", args: { key: "p1", title: "Part p1", prompt: "Count buoys." } } }])); return sent.end(); }
    sent.say("Root.");
    sent.end();
  };
  const { out } = await at.soon(at.orbit.me.call(createQuestion, { words: "Count buoys with swarm." }));
  const sent = at.request({ key: out.turn, words: "Count buoys with swarm.", about: [{ on: { to: "item", item: out.turn }, seen: null, words: null, why: "here" }] });
  await at.send(sent);
  await at.ends(sent, 15_000);
  assert.equal(partRan, true);
  assert.deepEqual([...at.orbit.me.all(swarmParts)].map(row => [row.agent, row.state, row.why, row.result]), [["alphaino", "answered", null, "Part."]]);
});

test("Antigravity by ACP and Pi by RPC take parts, Pi with a subscription profile and no model of its own", { tags: ["agent.swarm", "agent.programs"] }, async t => {
  const at = withPlans(await desk(t, withTools));
  await at.install("agy", "pi");
  at.acts("plan");
  await at.check();
  await at.connect("agy", "pi");
  mkdirSync(join(at.dir, folderFor(piOwner({ device: at.orbit.store.device, me: at.orbit.person }), selectPi(null, { slot: 1, add: "openai-codex" })).slice(2)), { recursive: true });
  await at.real(at.orbit.me.call(scanPrograms, { kinds: ["pi"], pi: { slot: 1, add: "openai-codex" } }, press(at)));
  await at.connect("pi");
  let turns = 0;
  at.door.play = sent => {
    if (++turns === 1) { sent.bytes(piece([call("gulls", "How many gulls sit on the masts?", "agy"), call("rings", RINGS, "pi")])); return sent.end(); }
    sent.say("The parts answered.");
    sent.end();
  };
  const sent = await askRoot(at), root = sent.ask.request;
  await until(at, "the request is answered", () => at.state(sent)[0] === "answered");
  assert.deepEqual(rowsOf(at, root).map(row => [row.agent, row.state, row.why, row.result]), [["agy", "answered", null, "Nine boats pay."], ["pi", "answered", null, "Nine boats pay."]]);
  assert.deepEqual(started(at.seen()).map(one => one.kind).toSorted(), ["agy", "pi"]);
});

test("a waiting part that goes on after a restart answers with its question", { tags: ["agent.swarm", "agent.programs"] }, async t => {
  const { at, seen, acts } = await scripted(t);
  acts("hangs");
  await at.soon(at.orbit.me.call(updateSettings, { for: "device", set: { [atOnce.id]: 1 } }, press(at)));
  let turns = 0;
  at.door.play = sent => {
    if (++turns === 1) { sent.bytes(piece([call("one", BUOYS, "claude"), call("two", RINGS, "codex")])); return sent.end(); }
    sent.say("First done.");
    sent.end();
  };
  const first = await askRoot(at, "Count the buoys and the rings", "resumed"), root = first.ask.request;
  await until(at, "one part at work and one waiting", () => { const rows = rowsOf(at, root); return seen.length === 1 && rows.length === 2 && rows.some(row => row.state === "working") && rows.some(row => row.state === "waiting"); });
  acts("", "Seven buoys.");
  await reopen(at);
  await until(at, "the waiting part answered", () => rowsOf(at, root).some(row => row.agent === "codex" && row.state === "answered"), 8_000);
  assert.deepEqual(rowsOf(at, root).map(row => [row.agent, row.state, row.why, row.result]), [["claude", "failed", "interrupted", null], ["codex", "answered", null, "Seven buoys."]]);
  assert.equal(seen.find(one => one.kind === "codex")!.input, RINGS);
});

test("after a restart a waiting part does not begin when its program is no longer connected, and says why", { tags: ["agent.swarm", "agent.programs"] }, async t => {
  const { at, seen, acts } = await scripted(t);
  acts("hangs");
  await at.soon(at.orbit.me.call(updateSettings, { for: "device", set: { [atOnce.id]: 1 } }, press(at)));
  let turns = 0;
  at.door.play = sent => {
    if (++turns === 1) { sent.bytes(piece([call("one", BUOYS, "claude"), call("two", RINGS, "codex")])); return sent.end(); }
    sent.say("First done.");
    sent.end();
  };
  const first = await askRoot(at, "Count the buoys and the rings", "disconnected"), root = first.ask.request;
  await until(at, "one part at work and one waiting", () => { const rows = rowsOf(at, root); return seen.length === 1 && rows.length === 2 && rows.some(row => row.state === "working") && rows.some(row => row.state === "waiting"); });
  await at.soon(at.orbit.me.call(disconnectProgram, { kind: "codex" }));
  await reopen(at);
  await until(at, "the waiting part closed", () => rowsOf(at, root).some(row => row.agent === "codex" && row.state === "stopped"), 5_000);
  assert.deepEqual(rowsOf(at, root).map(row => [row.agent, row.state, row.why]), [["claude", "failed", "interrupted"], ["codex", "stopped", "changed"]]);
  assert.equal(seen.filter(one => one.kind === "codex").length, 0);
});

test("erasing a request ends its waiting parts and starts none of them", { tags: ["agent.swarm", "agent.programs"] }, async t => {
  const { at, seen, acts } = await scripted(t);
  acts("hangs");
  await at.soon(at.orbit.me.call(updateSettings, { for: "device", set: { [atOnce.id]: 1 } }, press(at)));
  let turns = 0;
  at.door.play = sent => {
    if (++turns === 1) { sent.bytes(piece([call("one", BUOYS, "claude"), call("two", RINGS, "codex")])); return sent.end(); }
    sent.say("First done.");
    sent.end();
  };
  const first = await askRoot(at, "Count the buoys and the rings", "purged"), root = first.ask.request;
  await until(at, "one part at work and one waiting", () => { const rows = rowsOf(at, root); return seen.length === 1 && rows.length === 2 && rows.some(row => row.state === "working") && rows.some(row => row.state === "waiting"); });
  await at.soon(at.orbit.me.call(purgeRequests, { requests: [root] }, { press: at.orbit.press(), expect: at.orbit.me.get(requests, root)!.$.revision }));
  await until(at, "parts closed", () => rowsOf(at, root).length === 2 && rowsOf(at, root).every(row => !["waiting", "working", "publishing"].includes(row.state)), 5_000);
  await at.pass(100);
  assert.equal(at.orbit.me.get(requests, root), undefined);
  assert.ok(rowsOf(at, root).every(row => row.state === "stopped"));
  assert.equal(seen.filter(one => one.kind === "codex").length, 0);
});

test("a window without this device's process service (a read-only second window) does not begin a resumed part", { tags: ["agent.swarm", "agent.programs"] }, async t => {
  const { at, seen, setComputer, acts } = await scripted(t);
  acts("hangs");
  await at.soon(at.orbit.me.call(updateSettings, { for: "device", set: { [atOnce.id]: 1 } }, press(at)));
  let turns = 0;
  at.door.play = sent => {
    if (++turns === 1) { sent.bytes(piece([call("one", BUOYS, "claude"), call("two", RINGS, "codex")])); return sent.end(); }
    sent.say("First done.");
    sent.end();
  };
  const first = await askRoot(at, "Count the buoys and the rings", "second-window"), root = first.ask.request;
  await until(at, "one part at work and one waiting", () => { const rows = rowsOf(at, root); return seen.length === 1 && rows.length === 2 && rows.some(row => row.state === "working") && rows.some(row => row.state === "waiting"); });
  acts("", "Seven buoys.");
  setComputer(false);
  await reopen(at);
  await until(at, "the waiting part closed", () => rowsOf(at, root).some(row => row.agent === "codex" && row.state === "stopped"), 5_000);
  assert.deepEqual(rowsOf(at, root).map(row => [row.agent, row.state, row.why]), [["claude", "failed", "interrupted"], ["codex", "stopped", null]]);
  assert.equal(seen.filter(one => one.kind === "codex").length, 0, "a window without the process service starts no program");
});

test("a batch purgeRequests of two roots stops and clears the prompts of parts under every root", { tags: ["agent.swarm", "agent.programs"] }, async () => {
  const rootA = "request:root-a" as const, rootB = "request:root-b" as const;
  const rows = new Map<string, SwarmPartRow>(), saved: UpdateInput[] = [];
  for (const [root, slot] of [[rootA, 0], [rootA, 1], [rootB, 0], [rootB, 1]] as const) {
    const part = `part:${digest(JSON.stringify([root, slot]))}` as SwarmPartRow["part"];
    rows.set(part, { part, root, parent: root, request: `request:sub-${root}-${slot}`, run: null, depth: 1, agent: "codex", title: "T", prompt: "Keep this brief", state: slot === 0 ? "working" : "waiting", activity: "", why: null, cost: null, result: null, session: "s1", startedAt: "2026-12-30T00:00:00.000Z", endedAt: null, model: null, thinking: null, place: null, name: null } as unknown as SwarmPartRow);
  }
  const context = {
    work: {
      once: (_key: string, _lane: string, run: () => unknown) => { void run(); },
      run: async (_options: unknown, run: (caller: { call(operation: unknown, input: UpdateInput): Promise<unknown> }) => unknown) => run({
        call: async (_operation: unknown, input: UpdateInput) => {
          saved.push(input);
          const row = rows.get(input.part)!;
          rows.set(input.part, { ...row, state: input.state ?? row.state, prompt: input.state ? "" : row.prompt });
        },
      }),
    },
  } as unknown as Context;
  const swarm = new Swarm(context, "s1");
  const tx = {
    get: (_of: unknown, key: string) => rows.get(key),
    onSaved: (run: () => void) => { run(); },
  } as unknown as Tx;
  swarm.erased(tx, [rootA, rootB]);
  await new Promise(done => setImmediate(done));
  assert.equal(saved.length, 4);
  for (const row of rows.values()) {
    assert.equal(row.state, "stopped", `row of ${row.root} is stopped`);
    assert.equal(row.prompt, "", `row of ${row.root} loses its prompt`);
  }
});
