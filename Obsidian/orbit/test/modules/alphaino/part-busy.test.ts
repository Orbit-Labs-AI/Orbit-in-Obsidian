import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { BUILT_IN } from "../../../src/contracts/agent.ts";
import { createQuestion, getChat, sendQuestion, turns } from "../../../src/contracts/alphaino.ts";
import { swarmParts, type SwarmPartRow } from "../../../src/contracts/crew.ts";
import { steps } from "../../../src/contracts/tool.ts";
import { agentEntry, contract, give, implement, Refusal, type AgentEntry, type Module } from "../../../src/kernel/index.ts";
import { MODEL, piece } from "./door.ts";
import { about } from "./harbour.ts";
import { Lab } from "./lab.ts";

const QUESTION = "How many buoys float in the harbour?";
const rowsOf = (lab: Lab, root: string) => [...lab.orbit.me.all(swarmParts)].filter(row => row.root === root);
const rowOf = (lab: Lab, root: string, title: string): SwarmPartRow | undefined => rowsOf(lab, root).find(row => row.title === title);
const ended = (row: SwarmPartRow | undefined): boolean => row?.state === "answered" || row?.state === "failed";
const call = (key: string, prompt: string) => ({ functionCall: { name: "swarm", args: { key, title: `Part ${key}`, prompt } } });
const refused = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code;

interface Overlap {
  lab: Lab;
  partOneHeld(): boolean;
  releasePartOne(): void;
  releasePartTwo(): void;
  partTwoRequest(): string | undefined;
  holdReads(on: boolean): void;
  releaseRead(): void;
  readEntered(): boolean;
  denyRequest(request: string | undefined): void;
  asTwo(): ReturnType<AgentEntry["open"]>;
}

async function overlapLab(t: TestContext, getRoot: () => string): Promise<Overlap> {
  let entry!: AgentEntry, denied: string | undefined, partOneRequest: string | undefined, partTwoRequest: string | undefined;
  const probeContract = contract({
    id: "tool", name: { zh: "探针", en: "Probe" }, uses: [agentEntry],
    gives: [give(steps, { id: "part-busy-probe.steps", feature: "agent.approval", data: {} })],
  });
  const probePart: Module = {
    of: probeContract,
    load: async () => ({
      default: implement(probeContract, context => {
        entry = context.use(agentEntry);
        return {
          gives: { "part-busy-probe.steps": { run: async () => { throw new Refusal("over", "unused"); } } },
        };
      }),
    }),
  };
  const guardContract = contract({ id: "part-busy-guard", name: { zh: "守卫", en: "Guard" }, guards: true });
  const guardPart: Module = {
    of: guardContract,
    load: async () => ({
      default: implement(guardContract, () => ({
        guard: {
          may: asked => asked.operation.id === sendQuestion.id && denied !== undefined && (asked.input as { readonly request?: string } | null)?.request === denied
            ? { yes: false as const, code: "not-allowed", says: { zh: "此子任务现在不许发送", en: "This part may not be sent now" } }
            : { yes: true as const },
          sees: () => true,
        },
      })),
    }),
  };
  const lab = new Lab({ more: [probePart, guardPart] });
  const partOneGate = Promise.withResolvers<void>(), partTwoGate = Promise.withResolvers<void>(), readGate = Promise.withResolvers<void>();
  let partOpens = 0, partOneInReach = false, holdReads = false, readsInside = false;
  const startWorker = lab.workers.service.start.bind(lab.workers.service);
  lab.workers.service.start = (id, signal) => {
    const channel = startWorker(id, signal);
    let mineIsFirstPart = false;
    const messages = (async function* () {
      for await (const message of channel.messages) {
        if (mineIsFirstPart && message && typeof message === "object" && (message as { kind?: string }).kind === "ready") {
          partOneInReach = true;
          await partOneGate.promise;
        }
        yield message;
      }
    })();
    return {
      post(message: unknown, move?: readonly unknown[]) {
        if (message && typeof message === "object" && (message as { kind?: string }).kind === "open") {
          const agentId = (message as { agentId?: string }).agentId;
          if (typeof agentId === "string" && agentId.includes("/")) {
            partOpens++;
            mineIsFirstPart = partOpens === 1;
          }
        }
        channel.post(message, move);
      },
      messages,
    };
  };
  const openDoor = lab.door.open.bind(lab.door);
  lab.door.open = async input => {
    if (input.request !== getRoot()) {
      if (partOneRequest === undefined) partOneRequest = input.request;
      else if (input.request !== partOneRequest && partTwoRequest === undefined) {
        partTwoRequest = input.request;
        await partTwoGate.promise;
      }
    }
    return openDoor(input);
  };
  await lab.open();
  await lab.soon(lab.orbit.part("tool").start());
  await lab.soon(lab.orbit.part("part-busy-guard").start());
  const { me, store } = lab.orbit;
  me.live(turns, {}, () => undefined);
  me.live(swarmParts, {}, () => undefined);
  const texts = store.archive.texts.bind(store.archive);
  store.archive.texts = async (of, ids, field) => {
    if (holdReads) {
      holdReads = false;
      readsInside = true;
      await readGate.promise;
    }
    return texts(of, ids, field);
  };
  const life = new AbortController();
  t.after(async () => {
    partOneGate.resolve();
    partTwoGate.resolve();
    readGate.resolve();
    life.abort();
    store.archive.texts = texts;
    await lab.device.close();
    lab.workers.dispose();
  });
  await lab.pass();
  return {
    lab,
    partOneHeld: () => partOneInReach,
    releasePartOne: () => partOneGate.resolve(),
    releasePartTwo: () => partTwoGate.resolve(),
    partTwoRequest: () => partTwoRequest,
    holdReads: on => { holdReads = on; },
    releaseRead: () => readGate.resolve(),
    readEntered: () => readsInside,
    denyRequest: request => { denied = request; },
    asTwo: () => entry.open({
      agent: { id: BUILT_IN, model: MODEL, session: "run:turn-three" },
      from: lab.orbit.me, signal: life.signal, answer: { at: "own-chat" },
      bounds: () => ({ yes: true }),
    }),
  };
}

function playParts(lab: Lab, getRoot: () => string): void {
  let rootTurns = 0;
  lab.door.play = sent => {
    if (sent.answer.input.request !== getRoot()) {
      sent.say("Seven buoys.");
      sent.end();
      return;
    }
    if (rootTurns++ === 0) {
      sent.bytes(piece([call("p1", "First bay brief: count the buoys."), call("p2", "Second bay brief: count the buoys.")]));
      sent.end();
      return;
    }
    sent.say("Root done.");
    sent.end();
  };
}

test("a Swarm part from a chat turn answers while turn 2 getChat overlaps its sendQuestion reach", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  let root = "";
  const env = await overlapLab(t, () => root), { lab } = env;
  const { turn, chat } = (await lab.soon(lab.orbit.me.call(createQuestion, { words: QUESTION }))).out;
  const request = lab.request({ key: turn, words: QUESTION, about: [about(turn)] });
  root = request.ask.request;
  playParts(lab, () => root);
  await lab.send(request);
  await lab.until("part two is parked at the door", () => env.partTwoRequest() !== undefined);
  await lab.until("part one's sendQuestion reach is open inside begin()", () => env.partOneHeld());

  env.holdReads(true);
  const readDone = env.asTwo().call(getChat, { chat }).then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }));
  await lab.until("turn two getChat is reading inside alphaino", () => env.readEntered());

  env.releasePartTwo();
  let ticks = 0;
  await lab.until("part two had its chance to start under the overlap", () => rowOf(lab, root, "Part p2")?.state === "failed" || ++ticks >= 80);
  const earlyTwo = rowOf(lab, root, "Part p2")!;
  assert.notEqual(earlyTwo.why, "busy", "part two must not fail with Refusal busy while turn 2 getChat overlaps part one's sendQuestion");
  assert.notEqual(earlyTwo.state, "failed", "part two must not fail while the overlapping read is still open");

  env.releasePartOne();
  await lab.until("part one answers before getChat is released", () => ended(rowOf(lab, root, "Part p1")), 15_000);
  env.releaseRead();
  await lab.until("part two answers after the overlapping read finishes", () => ended(rowOf(lab, root, "Part p2")), 15_000);

  const partOne = rowOf(lab, root, "Part p1")!, partTwo = rowOf(lab, root, "Part p2")!;
  assert.deepEqual([partOne.state, partOne.why, partOne.result], ["answered", null, "Seven buoys."]);
  assert.deepEqual([partTwo.state, partTwo.why, partTwo.result], ["answered", null, "Seven buoys."]);
  assert.ok(lab.door.sent.some(one => one.event.body.includes("Second bay brief")), "the overlapping part reached the model");

  const read = await lab.soon(readDone, 10_000);
  assert.equal(read.ok, true, "the overlapping getChat also succeeded");
  if (read.ok) assert.ok(read.value.out.turns.some(row => row.words === QUESTION));

  await lab.ends(request, 20_000);
  await lab.pass(2_000);
  assert.deepEqual(lab.state(request), ["answered", null]);
});

test("sendQuestion still enforces permission guards under overlap and refuses unregistered callers", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  let root = "";
  const env = await overlapLab(t, () => root), { lab } = env;
  const { turn, chat } = (await lab.soon(lab.orbit.me.call(createQuestion, { words: QUESTION }))).out;
  const request = lab.request({ key: turn, words: QUESTION, about: [about(turn)] });
  root = request.ask.request;
  playParts(lab, () => root);
  await lab.send(request);
  await lab.until("part two is parked at the door", () => env.partTwoRequest() !== undefined);
  await lab.until("part one's sendQuestion reach is open inside begin()", () => env.partOneHeld());

  env.holdReads(true);
  const readDone = env.asTwo().call(getChat, { chat }).then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }));
  await lab.until("turn two getChat is reading inside alphaino", () => env.readEntered());

  const deniedRequest = env.partTwoRequest()!;
  env.denyRequest(deniedRequest);
  env.releasePartTwo();
  await lab.until("part two is refused by the permission guard", () => rowOf(lab, root, "Part p2")?.state === "failed");
  const partTwo = rowOf(lab, root, "Part p2")!;
  assert.deepEqual([partTwo.state, partTwo.why], ["failed", "rule"], "a forbidden part is refused by rule, not smuggled past guards or failed with busy");
  assert.ok(!lab.door.opened.some(one => one.input.request === deniedRequest && one.took.includes("send")), "the refused part asked the model nothing");
  assert.ok(!lab.door.sent.some(one => one.answer.input.request === deniedRequest), "nothing from the refused part reached the model");

  env.releasePartOne();
  await lab.until("part one still answers while getChat overlaps", () => ended(rowOf(lab, root, "Part p1")), 15_000);
  assert.deepEqual([rowOf(lab, root, "Part p1")?.state, rowOf(lab, root, "Part p1")?.why], ["answered", null]);
  env.releaseRead();
  const read = await lab.soon(readDone, 10_000);
  assert.equal(read.ok, true);
  await lab.ends(request, 20_000);
  await lab.pass(2_000);
  assert.deepEqual(lab.state(request), ["answered", null]);

  const runKey = "run:unregistered-part" as never;
  await assert.rejects(
    lab.soon(lab.orbit.me.call(sendQuestion, { request: request.ask.request, run: runKey }, { key: "unregistered-part" })),
    refused("over"),
    "sendQuestion refuses a reach with no part registered for it",
  );
  const stranger = lab.orbit.as({ person: "lin" }, "window");
  await assert.rejects(
    lab.soon(stranger.call(sendQuestion, { request: request.ask.request, run: runKey }, { key: "unregistered-part-2" })),
    (error: unknown) => error instanceof Refusal,
    "sendQuestion refuses a call from another person",
  );
});
