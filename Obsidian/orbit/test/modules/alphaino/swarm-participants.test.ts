import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN, drivers, type Driver, type DriverData } from "../../../src/contracts/agent.ts";
import { alphainoModule, createQuestion, getSources, readingOf, readings, sendQuestion } from "../../../src/contracts/alphaino.ts";
import { comments, createComment } from "../../../src/contracts/comment.ts";
import { privacy } from "../../../src/contracts/context.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { documentModule, ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { clipboard } from "../../../src/contracts/services.ts";
import { atOnce, crewLimits, listParts, piModel, startPart, stopPart, swarmParts, type Assignment, type PartKey } from "../../../src/contracts/crew.ts";
import type { Handle, RequestKey } from "../../../src/contracts/mention.ts";
import type { WorkerChannel } from "../../../src/contracts/services.ts";
import { plans, toolModule } from "../../../src/contracts/tool.ts";
import { talk } from "../../../src/modules/alphaino/talk.ts";
import { contract, give, implement, operation, Refusal, shape, switchModule, text, updateSettings, type Item, type Key, type Module } from "../../../src/kernel/index.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { about, aboutLine, LINE, parts } from "./harbour.ts";
import { piece, type Sent } from "./door.ts";
import { Lab } from "./lab.ts";

const ARGON = "google/gemini-4-argon";
const toolPart: Module = { of: toolModule, load: () => import("../../../src/modules/tool/index.ts") };
const refused = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code;
const brief = (key: string, prompt = `Count the buoys of ${key}.`) => ({ key, title: `Part ${key}`, prompt });
const call = (key: string, prompt?: string) => ({ functionCall: { name: "swarm", args: brief(key, prompt) } });
const part = (key: string, prompt?: string): Assignment => ({ agent: BUILT_IN, title: `Part ${key}`, prompt: prompt ?? `Count the buoys of ${key}.` });
const rowsOf = (lab: Lab, root: string) => [...lab.orbit.me.all(swarmParts)].filter(row => row.root === root);
const rowOf = (lab: Lab, part: PartKey) => lab.orbit.me.get(swarmParts, part);
/** The run of the request opens the door before any part does. */
const isRoot = (lab: Lab, answer: { readonly input: { readonly request: string } }) => answer === lab.door.opened[0];
/** What the worker of one part wrote to its own storage; the name of that storage carries the request of the part. */
const kept = (lab: Lab, request: string) => JSON.stringify([...lab.disks.entries()].filter(([name]) => name.includes(`alphaino/${request}`)).map(([, disk]) => disk.writes));
const closedAll = (lab: Lab) => assert.equal(lab.heard.filter(kind => kind === "closed").length, lab.workers.started.length, "every worker ended by its own close");

const docPart: Module = { of: documentModule, load: () => import("../../../src/modules/document/index.ts") };
const dmPart: Module = { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") };
const guardPart: Module = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };
/** A classifier that keeps the given addresses out of every shared answer. */
function privacyPart(hidden: ReadonlySet<string>): Module {
  const of = contract({ id: "test-privacy", gives: [give(privacy, { id: "test-privacy.classifier", feature: "context.privacy", data: {} })] });
  const code = { classify: (key: Key) => hidden.has(key) ? "private" : "shared" };
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "test-privacy.classifier": code } }) as never) }) };
}
const copyLink = operation({
  id: "samplerest.copy-link", feature: "samplerest.read", does: "read", agent: "may", uses: [clipboard],
  name: { zh: "复制链接", en: "Copy a link" }, what: { zh: "把链接写进剪贴板。", en: "Writes a link into the clipboard." },
  input: shape({ link: text(200) }), output: shape({ copied: text(200) }),
});
const find = operation({
  id: "samplerest.find", feature: "samplerest.read", does: "read", agent: "may",
  name: { zh: "找一找", en: "Find" }, what: { zh: "按词找笔记，只给出名字。", en: "Finds notes by words and gives their names only." },
  input: shape({ words: text(200) }), output: shape({ hits: text(2_000) }),
});
const renamed = operation({
  id: "samplerest.new-name", feature: "samplerest.read", does: "read", agent: "may", replaces: ["samplerest.old-name"],
  name: { zh: "新名字", en: "New name" }, what: { zh: "回答它读到的名字。", en: "Answers the name it read." },
  input: shape({}), output: shape({ found: text(200) }),
});
let pageOpened = 0;
const openPage = operation({
  id: "samplerest.open-page", feature: "samplerest.read", does: "read", agent: "may", opens: "page",
  name: { zh: "打开页面", en: "Open a page" }, what: { zh: "打开一个页面。", en: "Opens a page." },
  input: shape({}), output: shape({ opened: text(200) }),
});
const sampleRest: Module = {
  of: contract({ id: "samplerest", operations: { copyLink, find, renamed, openPage } }),
  load: async () => ({
    default: implement(contract({ id: "samplerest", operations: { copyLink, find, renamed, openPage } }), () => ({
      operations: { copyLink: () => ({ copied: "link" }), find: () => ({ hits: "Notes/Other.md" }), renamed: () => ({ found: "renamed" }), openPage: () => { pageOpened += 1; return { opened: "page" }; } },
    }) as never),
  }),
};

/** A lab whose agent has tools, as every request that may hand out a part has. */
async function openLab(t: { after(close: () => unknown): void }, more: readonly Module[] = [], { notes, team = false }: { notes?: MemoryPages; team?: boolean } = {}): Promise<Lab> {
  const lab = new Lab({ more: [toolPart, ...more], ...(notes && { notes }) });
  if (team) {
    const base = lab.device.setup.bind(lab.device);
    lab.device.setup = () => ({ ...base(), workspace: { kind: "team", name: "Team" } });
  }
  await lab.open();
  lab.orbit.me.live(plans, {}, () => undefined);
  t.after(() => lab.device.close());
  return lab;
}
async function driverOf(lab: Lab): Promise<Driver> {
  const items: Item<DriverData, Driver>[] = [];
  lab.orbit.me.items(drivers, all => { items.splice(0, items.length, ...all); });
  await lab.pass();
  return items.find(one => one.data.agent === BUILT_IN)!.load();
}

test("the built-in agent hands a part to a worker of its own, joins its answer once and records its cost", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  const bodies: string[] = [];
  let turns = 0;
  lab.door.play = sent => {
    if (!isRoot(lab, sent.answer)) {
      bodies.push(sent.event.body);
      sent.say("Seven buoys.");
      return sent.end();
    }
    if (++turns === 1) {
      sent.bytes(piece([call("buoys", "How many buoys float in the harbour? Answer with the number alone.")]));
      return sent.end();
    }
    sent.say("The part answered.");
    sent.end();
  };
  const sent = await lab.ask(), root = sent.ask.request;
  await lab.ends(sent, 15_000);
  await lab.pass(6_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  assert.equal(turns, 2);
  assert.deepEqual(lab.said().map(one => one.text), ["The part answered.\n\nSeven buoys."], "the answer of the part stands in the answer once");
  const { out } = await lab.soon(lab.orbit.me.call(listParts, { root }));
  assert.equal(out.parts.length, 1);
  const [one] = out.parts;
  assert.equal(one!.agent, BUILT_IN);
  assert.equal(one!.depth, 1);
  assert.equal(one!.state, "answered");
  assert.equal(one!.why, null);
  assert.equal(out.active, 0);
  assert.equal(rowOf(lab, one!.part)?.result, "Seven buoys.");
  assert.ok(out.totalCost, "the part records what it spent");
  assert.ok(out.totalCost!.inputTokens > 0);
  assert.equal(out.totalCost!.scope, "attempt");
  assert.equal(bodies.length, 1);
  assert.match(bodies[0]!, /How many buoys float/);
  assert.doesNotMatch(bodies[0]!, /How many labels/, "the part gets its brief alone, not what the question was about");
  assert.match(bodies[0]!, /"swarm"/);
  for (const tool of ["read", "change", "help", "ask"]) assert.doesNotMatch(bodies[0]!, new RegExp(`"${tool}"`), `a part has no ${tool} tool`);
  assert.ok(kept(lab, one!.request).length > 2, "the part has a storage of its own");
  assert.doesNotMatch(kept(lab, one!.request), /How many buoys float/, "the storage of the part's worker never holds its brief");
  closedAll(lab);
});

test("each refused Swarm part gets a fresh error with the same subscription explanation", async t => {
  const lab = await openLab(t), program = await driverOf(lab);
  const worker = program.participants!(lab.request().ask).get(BUILT_IN)!;
  const refused = () => {
    try { worker.permits({ ...part("one"), model: piModel(0, "local/model") }, { shared: false }); }
    catch (error) {
      assert.ok(error instanceof Refusal);
      assert.equal(error.code, "not-allowed");
      assert.match(error.says.en, /subscription signed in to Pi.*API model/i);
      return error;
    }
    assert.fail("expected a subscription refusal");
  };
  const one = refused(), two = refused();
  assert.deepEqual(one.says, two.says);
  assert.ok(one !== two, "a refusal cannot retain the load-time stack");
});

test("a part answers with the model and the effort the person confirmed for the request, and may name no other", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  const base = await lab.door.terms({}, new AbortController().signal);
  lab.door.terms = async ({ model, level }) => ({ ...base, model: model ?? base.model, level: level ?? base.level, seal: `seal-${model ?? base.model}-${level ?? base.level}` });
  let turns = 0;
  lab.door.play = sent => {
    if (!isRoot(lab, sent.answer)) {
      sent.say("Seven buoys.");
      return sent.end();
    }
    if (++turns === 1) {
      sent.bytes(piece([call("buoys", "How many buoys float in the harbour?")]));
      return sent.end();
    }
    sent.say("The part answered.");
    sent.end();
  };
  const item = await lab.question(), req = lab.request({
    key: "wished",
    words: lab.orbit.me.get(comments, item)?.said.text ?? "",
    about: [{ on: { to: "item", item }, seen: null, words: null, why: "here" }],
    to: [{ agent: { person: "ada", agent: BUILT_IN }, wish: { model: ARGON, thinking: "low" } }],
  });
  await lab.send(req);
  await lab.ends(req, 15_000);
  assert.deepEqual(lab.state(req), ["answered", null]);
  assert.equal(lab.door.opened.length, 2, "the request and its part each asked the model once");
  for (const one of lab.door.opened) {
    assert.equal(one.input.model, ARGON, "no part goes to a model the person did not confirm");
    assert.equal(one.input.level, "low", "no part goes to an effort the person did not confirm");
  }
  const program = await driverOf(lab), worker = program.participants!(req.ask).get(BUILT_IN)!, plain = program.participants!(lab.request().ask).get(BUILT_IN)!;
  assert.equal(worker.permits({ ...part("one"), model: ARGON }, { shared: false }), true);
  assert.equal(worker.permits({ ...part("one"), thinking: "low" }, { shared: false }), true);
  assert.equal(worker.permits({ ...part("one"), model: base.model }, { shared: false }), false, "the model of the device is not the confirmed one");
  assert.equal(worker.permits({ ...part("one"), thinking: "high" }, { shared: false }), false);
  assert.equal(plain.permits({ ...part("one"), model: ARGON }, { shared: false }), false, "without a confirmed model a part names none");
  assert.equal(plain.permits(part("one"), { shared: false }), true);
});

test("a part goes to the model, the effort and the seal the person confirmed, whatever the device offers now", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  const base = await lab.door.terms({}, new AbortController().signal);
  let asked = 0, askedByRoot = 0, drifted = false;
  lab.door.terms = async ({ model, level }) => {
    asked++;
    const one = model ?? (drifted ? base.model : ARGON), deep = level ?? (drifted ? base.level : "low");
    return { ...base, model: one, level: deep, seal: `seal-${one}-${deep}` };
  };
  let turns = 0;
  lab.door.play = sent => {
    if (!isRoot(lab, sent.answer)) {
      sent.say("Seven buoys.");
      return sent.end();
    }
    if (++turns === 1) {
      sent.bytes(piece([call("buoys", "How many buoys float in the harbour?")]));
      sent.end();
      askedByRoot = asked;
      drifted = true;
      return;
    }
    sent.say("The part answered.");
    sent.end();
  };
  const sent = await lab.ask();
  await lab.ends(sent, 15_000);
  await lab.pass(6_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  assert.equal(asked, askedByRoot, "a part asks for no terms of its own");
  assert.equal(lab.door.opened.length, 2);
  for (const one of lab.door.opened) {
    assert.equal(one.input.model, ARGON, "no part goes to a model the person did not confirm");
    assert.equal(one.input.level, "low", "no part goes to an effort the person did not confirm");
    assert.equal(one.input.seal, `seal-${ARGON}-low`, "no part goes under a seal the person did not confirm");
  }
});

test("a part hands a part of its own to another worker, and the third level is refused", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  let turns = 0, first = 0, second = 0;
  lab.door.play = sent => {
    const { body } = sent.event;
    if (isRoot(lab, sent.answer)) {
      if (++turns === 1) {
        sent.bytes(piece([call("one", "Level one: count the buoys.")]));
        return sent.end();
      }
      sent.say("Root done.");
      return sent.end();
    }
    if (/Level one/.test(body)) {
      if (++first === 1) {
        sent.bytes(piece([call("two", "Level two: count the mooring rings.")]));
        return sent.end();
      }
      sent.say("One done.");
      return sent.end();
    }
    if (++second === 1) {
      sent.bytes(piece([call("three", "Level three: count the masts.")]));
      return sent.end();
    }
    assert.match(body, /depth-limit/);
    sent.say("Two done.");
    sent.end();
  };
  const sent = await lab.ask(), root = sent.ask.request;
  await lab.ends(sent, 20_000);
  await lab.pass(6_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  assert.deepEqual(lab.said().map(one => one.text), ["Root done.\n\nOne done.\n\nTwo done."]);
  assert.deepEqual(rowsOf(lab, root).map(row => [row.depth, row.state, row.result]), [[1, "answered", "One done."], [2, "answered", "Two done."]]);
  closedAll(lab);
});

test("stopping a part ends its worker at once, keeps what the other parts said and leaves no worker open", { tags: ["agent.swarm", "agent.stop", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  let turns = 0;
  lab.door.play = sent => {
    if (isRoot(lab, sent.answer)) {
      if (++turns === 1) {
        sent.bytes(piece([call("slow", "Wait for the tide."), call("quick", "Count the buoys.")]));
        return sent.end();
      }
      sent.say("Root done.");
      return sent.end();
    }
    if (/Wait for the tide/.test(sent.event.body)) return;
    sent.say("Seven buoys.");
    sent.end();
  };
  const sent = await lab.ask(), root = sent.ask.request;
  await lab.until("the slow part is at work", () => rowsOf(lab, root).some(row => row.title === "Part slow" && row.state === "working"));
  const slow = rowsOf(lab, root).find(row => row.title === "Part slow")!, opened = lab.door.opened.find(one => one.input.request === slow.request)!;
  assert.equal(opened.input.signal.aborted, false);
  await lab.soon(lab.orbit.me.call(stopPart, { part: slow.part }, { press: lab.orbit.press() }));
  assert.equal(opened.input.signal.aborted, true, "the model call of a stopped part ends at once");
  assert.equal(rowOf(lab, slow.part)?.state, "stopped");
  await lab.ends(sent, 15_000);
  await lab.pass(6_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  assert.deepEqual(lab.said().map(one => one.text), ["Root done.\n\nSeven buoys."]);
  assert.equal((await lab.soon(lab.orbit.me.call(listParts, { root }))).out.active, 0);
  assert.doesNotMatch(kept(lab, slow.request), /Wait for the tide/, "a stopped part leaves no brief behind");
  closedAll(lab);
});

test("the parts of a stopped request end with it", { tags: ["agent.swarm", "agent.stop", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  let turns = 0;
  lab.door.play = sent => {
    if (!isRoot(lab, sent.answer) || ++turns > 1) return;
    sent.bytes(piece([call("slow", "Wait for the tide.")]));
    sent.end();
  };
  const sent = await lab.ask(), root = sent.ask.request;
  await lab.until("the part is at work", () => rowsOf(lab, root).some(row => row.state === "working"));
  const [row] = rowsOf(lab, root), opened = lab.door.opened.find(one => one.input.request === row!.request)!;
  await lab.soon(lab.port().stop(root));
  assert.equal(opened.input.signal.aborted, true);
  await lab.ends(sent, 15_000);
  await lab.pass(6_000);
  assert.equal(rowOf(lab, row!.part)?.state, "stopped");
  assert.equal((await lab.soon(lab.orbit.me.call(listParts, { root }))).out.active, 0);
  assert.doesNotMatch(kept(lab, row!.request), /Wait for the tide/);
  closedAll(lab);
});

test("a part that may not be sent starts no worker and reaches no provider", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const guardOf = contract({ id: "test-send", guards: true });
  let deny = false, root: string | undefined;
  const sendGuard: Module = {
    of: guardOf,
    load: async () => ({
      default: implement(guardOf, () => ({
        guard: {
          may: asked => asked.operation.id === sendQuestion.id && deny && (asked.input as { readonly request?: string } | null)?.request !== root
            ? { yes: false, code: "not-allowed", says: { zh: "现在不许把子任务发给模型", en: "No part may be sent to the model now" } }
            : { yes: true },
          sees: () => true,
        },
      })),
    }),
  };
  const lab = await openLab(t, [sendGuard]);
  let turns = 0;
  lab.door.play = sent => {
    if (!isRoot(lab, sent.answer)) {
      sent.say("Seven buoys.");
      return sent.end();
    }
    if (++turns === 1) {
      sent.bytes(piece([call("p1", "Bay one: count the buoys."), call("p2", "Bay two: count the buoys."), call("p3", "Bay three: count the buoys.")]));
      sent.end();
      deny = true;
      return;
    }
    sent.say("Root done.");
    sent.end();
  };
  const item = await lab.question(), sent = lab.request({
    key: "guarded",
    words: lab.orbit.me.get(comments, item)?.said.text ?? "",
    about: [{ on: { to: "item", item }, seen: null, words: null, why: "here" }],
  });
  root = sent.ask.request;
  await lab.send(sent);
  await lab.ends(sent, 15_000);
  await lab.pass(6_000);
  assert.deepEqual(lab.state(sent), ["answered", null], "the request itself was allowed to leave");
  assert.deepEqual(lab.said().map(one => one.text), ["Root done."]);
  assert.deepEqual(rowsOf(lab, root).map(row => [row.state, row.why]), [["failed", "rule"], ["failed", "rule"], ["failed", "rule"]]);
  assert.equal(lab.door.sent.length, 2, "only the two turns of the request reached the provider");
  for (const one of lab.door.sent) assert.match(one.event.body, /How many labels/, "every request that left was the request of the person, not a part");
  assert.equal(lab.workers.started.length, 1, "a part that may not leave starts no worker");
  closedAll(lab);
});

test("parts wait for a free worker instead of failing when the pool is full", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "device", set: { [atOnce.id]: 4 } }));
  let turns = 0;
  lab.door.play = sent => {
    if (isRoot(lab, sent.answer)) {
      if (++turns === 1) {
        sent.bytes(piece([1, 2, 3, 4, 5].map(one => call(`p${one}`, `Bay ${one}: count the buoys.`))));
        return sent.end();
      }
      sent.say("Root done.");
      return sent.end();
    }
    sent.say(`Answer ${/Bay (\d)/.exec(sent.event.body)?.[1]}.`);
    sent.end();
  };
  const sent = await lab.ask(), root = sent.ask.request;
  await lab.ends(sent, 30_000);
  await lab.pass(6_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  assert.deepEqual(rowsOf(lab, root).map(row => [row.state, row.why ?? null]), [1, 2, 3, 4, 5].map(() => ["answered", null]));
  assert.deepEqual(lab.said().map(one => one.text), ["Root done.\n\nAnswer 1.\n\nAnswer 2.\n\nAnswer 3.\n\nAnswer 4.\n\nAnswer 5."]);
  assert.equal(lab.workers.started.length, 6, "every part found a worker in its turn");
  closedAll(lab);
});

test("a part waits longer than a reach may take for a free worker, and still answers", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "device", set: { [atOnce.id]: 4 } }));
  const held: Sent[] = [];
  let turns = 0, rootHeld: Sent | undefined;
  lab.door.play = sent => {
    if (isRoot(lab, sent.answer)) {
      if (++turns === 1) {
        sent.bytes(piece([1, 2, 3, 4].map(one => call(`p${one}`, `Bay ${one}: count the buoys.`))));
        return sent.end();
      }
      rootHeld = sent;
      return;
    }
    if (held.length < 3) {
      held.push(sent);
      return;
    }
    sent.say(`Answer ${/Bay (\d)/.exec(sent.event.body)?.[1]}.`);
    sent.end();
  };
  const sent = await lab.ask(), root = sent.ask.request;
  await lab.until("three parts asked the model", () => held.length === 3);
  assert.equal(rowsOf(lab, root).filter(row => row.state === "working").length, 4, "the fourth part is at work and has no worker");
  assert.equal(lab.workers.started.length, 4, "the request and three parts hold every worker of the pool");
  await lab.pass(70_000);
  for (const one of held) {
    one.say(`Answer ${/Bay (\d)/.exec(one.event.body)?.[1]}.`);
    one.end();
  }
  rootHeld!.say("Root done.");
  rootHeld!.end();
  await lab.ends(sent, 30_000);
  await lab.pass(6_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  assert.deepEqual(rowsOf(lab, root).map(row => [row.state, row.why ?? null]), [1, 2, 3, 4].map(() => ["answered", null]));
  assert.equal(lab.workers.started.length, 5);
});

test("closing a talk ends it at once, whatever its worker does", { tags: ["alphaino.program"] }, async () => {
  const posted: unknown[] = [];
  const channel = {
    post: (message: unknown) => { posted.push(message); },
    messages: { async *[Symbol.asyncIterator]() { yield { kind: "ready" }; await new Promise(() => undefined); } },
  };
  const now = talk(channel as unknown as WorkerChannel, {
    open: { kind: "open", vaultId: "vault", agentId: BUILT_IN },
    call: { callId: "run:one", revision: "one", model: "model", text: "run:one", route: { handle: "handle:1", model: "model", level: null, longest: 100, method: "api-key" } },
    take: () => undefined,
    say: () => undefined,
  });
  await Promise.resolve();
  now.close();
  assert.deepEqual(await Promise.race([now.ended, Promise.resolve("still waiting")]), { why: "interrupted" }, "a closed talk no longer waits for its worker");
  assert.deepEqual(posted.at(-1), { kind: "close", forget: true });
});

test("switching AlphainO off while parts run ends every part, its worker and its model call", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "device", set: { [atOnce.id]: 4 } }));
  const held: Sent[] = [];
  let turns = 0, rootHeld: Sent | undefined;
  lab.door.play = sent => {
    if (isRoot(lab, sent.answer)) {
      if (++turns === 1) {
        sent.bytes(piece([1, 2, 3, 4, 5].map(one => call(`p${one}`, `Bay ${one}: count the buoys.`))));
        return sent.end();
      }
      rootHeld = sent;
      return;
    }
    held.push(sent);
  };
  const sent = await lab.ask(), root = sent.ask.request;
  await lab.until("three parts asked the model", () => held.length === 3 && rootHeld !== undefined);
  assert.equal(lab.workers.started.length, 4, "the request and three parts hold every worker of the pool");
  await lab.soon(lab.orbit.me.call(switchModule, { for: "device", module: alphainoModule.id, on: false }, { press: lab.orbit.press() }));
  for (const one of [...held, rootHeld!]) {
    one.say("Seven buoys.");
    one.end();
  }
  await lab.pass(6_000);
  assert.ok(lab.door.opened.every(one => one.closed > 0), "no model call is left open");
  assert.equal(lab.workers.activeCount, 0, "no worker is left");
});

test("the production worker keeps the limits of the swarm and the boundaries of the person", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  lab.door.play = () => undefined;
  const sent = await lab.ask(), root = sent.ask.request;
  await lab.until("the model is asked", () => lab.door.opened.length > 0);
  const start = (input: Partial<Assignment> & { parent?: RequestKey }) =>
    lab.soon(lab.orbit.me.call(startPart, { root, parent: input.parent ?? root, agent: input.agent ?? BUILT_IN, title: input.title ?? "A part", prompt: input.prompt ?? "Count the buoys." })).then(({ out }) => out);
  const first = await start({ title: "First" });
  assert.equal(first.depth, 1);
  await lab.until("the first part is at work", () => rowOf(lab, first.part)?.state === "working");
  const second = await start({ parent: first.request, title: "Second" });
  assert.equal(second.depth, 2);
  await lab.until("the second part is at work", () => rowOf(lab, second.part)?.state === "working");
  await assert.rejects(start({ parent: second.request, title: "Third" }), refused("depth-limit"));
  for (let i = 3; i <= crewLimits.maxParts; i++) await start({ title: `Part ${i}` });
  assert.equal(rowsOf(lab, root).length, crewLimits.maxParts);
  await assert.rejects(start({ title: "One too many" }), refused("parts-limit"));
  await assert.rejects(start({ agent: "claude", title: "Another agent" }), refused("program-missing"));
  const other = lab.orbit.as({ person: "lin" }, "automatic");
  await assert.rejects(lab.soon(other.call(startPart, { root, parent: root, ...part("theirs") })), refused("cross-person"));
  const { out } = await lab.soon(lab.orbit.me.call(listParts, { root }));
  assert.equal(out.active, crewLimits.maxParts, "every part that was started is still there");
  assert.equal(out.parts.filter(one => one.state === "working").length, atOnce.normal, "no more parts run at once than the person allows");
  await lab.soon(lab.port().stop(root));
  await lab.ends(sent, 15_000);
  await lab.pass(6_000);

  const program = await driverOf(lab);
  const own = program.participants!(lab.request().ask);
  assert.deepEqual([...own.keys()], [BUILT_IN]);
  const worker = own.get(BUILT_IN)!;
  assert.equal(worker.owner, "ada");
  assert.equal(worker.permits(part("one"), { shared: false }), true);
  assert.equal(worker.permits({ ...part("one"), agent: "claude" }, { shared: false }), false);
  assert.equal(worker.permits({ ...part("one"), prompt: "   " }, { shared: false }), false);
  assert.equal(worker.permits({ ...part("one"), title: "" }, { shared: false }), false);
  assert.equal(worker.permits({ ...part("one"), prompt: "Count\u0000 the buoys" }, { shared: false }), false);
  assert.equal(program.participants!(lab.request({ asker: "lin" }).ask).size, 0, "nobody else gets a part of this device");
  assert.equal(program.participants!(lab.request({ to: [{ agent: { person: "lin", agent: BUILT_IN }, wish: null }] }).ask).size, 0);
});
const SECRET = "Notes/Secret.md", OPEN = "Notes/Harbour.md", OTHER = "Notes/Other.md", HIDDEN = "Notes/Hidden.md";
const words = new MemoryPages();
words.files.set(SECRET, "# Secret\n\nThe launch code is 42.\n");
words.files.set(OPEN, "# Harbour\n\nSeven buoys.\n");
words.files.set(OTHER, "# Other\n\nNine mooring rings.\n");
words.files.set(HIDDEN, "# Hidden\n\nOnly in the list of hits.\n");

test("a private note that AlphainO read for a shared answer stands in no line, no source and no log", { tags: ["alphaino.answer-sources", "context.privacy"] }, async t => {
  const hidden = new Set<string>();
  const lab = new Lab({ notes: words, more: [toolPart, ...parts, guardPart, privacyPart(hidden)] });
  const start = lab.device.setup.bind(lab.device), host = lab.device.host.bind(lab.device);
  lab.device.host = () => ({ ...host(), privacy: { tell: () => {} } });
  lab.device.setup = () => ({ ...start(), workspace: { kind: "team", name: "Harbour" } });
  await lab.open();
  t.after(() => lab.device.close());
  for (const id of ["guard", "document"]) await lab.soon(lab.orbit.part(id).start());
  lab.orbit.me.live(plans, {}, () => undefined);
  await lab.soon(lab.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  const { file: secret } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: SECRET }))).out;
  const { file: open } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: OPEN }))).out;
  hidden.add(secret);
  let turns = 0;
  lab.door.play = sent => {
    if (++turns === 1) {
      sent.bytes(piece([
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: SECRET } } } },
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: OPEN } } } },
      ]));
      return sent.end();
    }
    sent.say("SHOULD_NOT_SEND");
    sent.end();
  };
  const sent = await lab.ask();
  await lab.ends(sent, 15_000);
  assert.equal(lab.state(sent)[0], "failed", "a shared answer stops after a private tool read");
  assert.equal(turns, 1, "no second turn is sent");
  assert.equal(lab.orbit.me.get(readings, readingOf(sent.ask.request)), undefined, "no source line is kept for a shared answer that stopped");
});

test("what AlphainO read through its tools stands among the sources once each; a refusal and a list of hits stand nowhere", { tags: ["alphaino.answer-sources"] }, async t => {
  const lab = await openLab(t, [docPart, dmPart, sampleRest], { notes: words });
  const { file: open } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: OPEN }))).out;
  const { file: other } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: OTHER }))).out;
  const { file: hidden } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: HIDDEN }))).out;
  let turns = 0;
  lab.door.play = sent => {
    if (++turns === 1) {
      sent.bytes(piece([
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: OPEN } } } },
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: OPEN } } } },
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: OTHER } } } },
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: "Notes/Missing.md" } } } },
        { functionCall: { name: "read", args: { operation: "samplerest.find", input: { words: "hits" } } } },
      ]));
      return sent.end();
    }
    sent.say("Seven buoys and nine rings.");
    sent.end();
  };
  const sent = await lab.ask();
  await lab.ends(sent, 15_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  const row = lab.orbit.me.get(readings, readingOf(sent.ask.request))!;
  const addresses = row.sources.map(one => one.address);
  assert.equal(addresses.filter(one => one === open).length, 1, "a note that was read twice stands once");
  assert.equal(addresses.filter(one => one === other).length, 1, "the second note stands as well");
  assert.equal(addresses.length, new Set(addresses).size, "no source stands twice");
  assert.ok(!addresses.includes(hidden), "a name in a list of hits was not read");
  assert.ok(!addresses.some(one => /Missing/.test(one)), "what the model was refused was not read");
  assert.ok(row.sources.find(one => one.address === open)!.revision.length > 0, "the version it read stands by it");
});

test("the read of AlphainO calls no operation with a side effect", { tags: ["alphaino.program"] }, async t => {
  const lab = await openLab(t, [sampleRest]);
  let turns = 0;
  lab.door.play = sent => {
    if (++turns === 1) {
      sent.bytes(piece([
        { functionCall: { name: "read", args: { operation: "samplerest.copy-link", input: { link: "https://example.test" } } } },
        { functionCall: { name: "read", args: { operation: "samplerest.open-page", input: {} } } },
        { functionCall: { name: "read", args: { operation: "samplerest.new-name", input: {} } } },
      ]));
      return sent.end();
    }
    assert.match(sent.event.body, /not-allowed/, "the read that would write the clipboard is refused");
    assert.doesNotMatch(sent.event.body, /"opened":"page"/, "the read that would open a page is refused");
    assert.match(sent.event.body, /renamed/, "a read without a side effect still answers");
    sent.say("Done.");
    sent.end();
  };
  const sent = await lab.ask();
  await lab.ends(sent, 15_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  assert.equal(pageOpened, 0, "the page opener never ran");
});

test("only note text reads become sources: checks and lists do not, and paths and file keys count once with the version", { tags: ["alphaino.answer-sources"] }, async t => {
  const lab = await openLab(t, [docPart, dmPart, sampleRest], { notes: words });
  const { file: open } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: OPEN }))).out;
  const { file: other } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: OTHER }))).out;
  let turns = 0;
  lab.door.play = sent => {
    if (++turns === 1) {
      sent.bytes(piece([
        { functionCall: { name: "read", args: { operation: "document.check", input: { path: OPEN } } } },
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: "Notes/Harbour" } } } },
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: open } } } },
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: other } } } },
        { functionCall: { name: "read", args: { operation: "samplerest.find", input: { words: "hits" } } } },
      ]));
      return sent.end();
    }
    assert.match(sent.event.body, /Seven buoys/);
    sent.say("Seven buoys and nine rings.");
    sent.end();
  };
  const sent = await lab.ask();
  await lab.ends(sent, 15_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  const row = lab.orbit.me.get(readings, readingOf(sent.ask.request))!;
  const fileSources = row.sources.filter(one => one.address.startsWith("file:"));
  const addresses = fileSources.map(one => one.address);
  assert.deepEqual([...addresses].sort(), [open, other].sort(), JSON.stringify({ addresses, open, other }));
  for (const one of fileSources) {
    assert.ok(one.revision.length > 0, "the version the read returned stands by the note");
    assert.ok(one.title.length > 0, "the note has its title");
  }
});

test("notes read before a cut stay in the source line after Go on", { tags: ["alphaino.answer-sources"] }, async t => {
  const lab = await openLab(t, [docPart, dmPart], { notes: words });
  const { file: open } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: OPEN }))).out;
  const words0 = "Read the harbour";
  const { turn } = (await lab.soon(lab.orbit.me.call(createQuestion, { words: words0 }))).out;
  const about: [Handle, ...Handle[]] = [{ on: { to: "item", item: turn }, seen: null, words: null, why: "here" }];
  let step = 0;
  lab.door.play = sent => {
    if (++step === 1) {
      sent.bytes(piece([{ functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: open } } } }]));
      return sent.end();
    }
    if (step === 2) {
      assert.match(sent.event.body, /Seven buoys/);
      sent.say("Partial answer. ");
      return sent.end("MAX_TOKENS");
    }
    sent.say("Done.");
    sent.end();
  };
  const cut = await lab.send(lab.request({ key: turn, words: words0, about }));
  await lab.ends(cut, 15_000);
  assert.equal(lab.state(cut)[1], "cut");
  const cutRow = lab.orbit.me.get(readings, readingOf(cut.ask.request));
  assert.ok(cutRow?.sources.some(one => one.address === open && one.revision.length > 0), JSON.stringify(cutRow?.sources));
  const goOn = await lab.send(lab.request({ key: "again:go-on", words: words0, about: [...about, { on: { to: "item", item: cut.ask.request as Key }, seen: null, words: null, why: "chosen" }] }));
  await lab.ends(goOn, 15_000);
  assert.deepEqual(lab.state(goOn), ["answered", null]);
  const row = lab.orbit.me.get(readings, readingOf(goOn.ask.request));
  assert.ok(row?.sources.some(one => one.address === open && one.revision.length > 0), JSON.stringify(row?.sources));
});

async function openRealGuardLab(t: { after(close: () => unknown): void }, team: boolean, extra: readonly Module[] = [], files: Record<string, string> = {}): Promise<{ lab: Lab; notes: MemoryPages }> {
  const notes = new MemoryPages();
  notes.files.set(OPEN, "# Harbour\n\n" + LINE + "\n");
  for (const [path, text] of Object.entries(files)) notes.files.set(path, text);
  const lab = new Lab({ notes, more: [toolPart, ...parts, guardPart, ...extra] });
  const start = lab.device.setup.bind(lab.device), host = lab.device.host.bind(lab.device);
  if (team) {
    lab.device.host = () => ({ ...host(), privacy: { tell: () => {} } });
    lab.device.setup = () => ({ ...start(), workspace: { kind: "team", name: "Harbour" } });
  }
  await lab.open();
  t.after(() => lab.device.close());
  for (const id of ["guard", "document", "docmodel"]) await lab.soon(lab.orbit.part(id).start());
  lab.orbit.me.live(plans, {}, () => undefined);
  if (team) await lab.soon(lab.orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Private" } }));
  return { lab, notes };
}

test("a team shared answer records an ordinary unregistered note it read itself", { tags: ["alphaino.answer-sources", "context.privacy"] }, async t => {
  const UNREG = "Notes/SharedUnregistered.md";
  const { lab } = await openRealGuardLab(t, true, [], { [UNREG]: "# SharedUnregistered\n\nOrdinary unregistered body 5150.\n" });
  const { file: open } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: OPEN }))).out;
  assert.ok(![...lab.orbit.me.all(registeredFiles)].some(one => one.path === UNREG), "the note starts unregistered");
  const words = "What does the unregistered note say?";
  const { comment } = (await lab.soon(lab.orbit.me.call(createComment, { on: { item: open }, text: words }))).out;
  let turns = 0;
  lab.door.play = sent => {
    if (++turns === 1) {
      sent.bytes(piece([{ functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: UNREG } } } }]));
      return sent.end();
    }
    assert.match(sent.event.body, /Ordinary unregistered body 5150/);
    sent.say("It says 5150.");
    sent.end();
  };
  const sent = await lab.send(lab.request({ key: comment, words, about: [about(comment)] }));
  await lab.ends(sent, 15_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  assert.equal(turns, 2);
  assert.equal(lab.kept(sent)?.drew, false, "a shared unregistered note does not taint the answer");
  const row = lab.orbit.me.get(readings, readingOf(sent.ask.request))!;
  const source = row.sources.find(one => one.address === UNREG || one.title === "SharedUnregistered");
  assert.ok(source, JSON.stringify(row.sources));
  assert.equal(source.private, false);
  assert.ok(source.revision.length > 0);
});

test("solo comment reply and solo inline answer record an unregistered note without treating it as private", { tags: ["alphaino.answer-sources"] }, async t => {
  const UNREG = "Notes/Unregistered.md";
  const { lab, notes } = await openRealGuardLab(t, false, [], { [UNREG]: "# Unregistered\n\nSolo unregistered body 6260.\n" });
  assert.ok(![...lab.orbit.me.all(registeredFiles)].some(one => one.path === UNREG), "the note starts unregistered");
  let turn = 0;
  lab.door.play = sent => {
    if (++turn % 2 === 1) {
      sent.bytes(piece([{ functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: UNREG } } } }]));
      return sent.end();
    }
    assert.match(sent.event.body, /Solo unregistered body 6260/);
    sent.say(turn === 2 ? "Solo reply 6260." : "Below 6260.");
    sent.end();
  };
  const replyReq = await lab.ask();
  await lab.ends(replyReq, 15_000);
  assert.deepEqual(lab.state(replyReq), ["answered", null]);
  assert.equal(lab.kept(replyReq)?.why ?? null, null, JSON.stringify(lab.kept(replyReq)));
  assert.ok(lab.said().some(one => one.text.includes("Solo reply 6260")), JSON.stringify(lab.said()));
  const replyRow = lab.orbit.me.get(readings, readingOf(replyReq.ask.request))!;
  assert.ok(replyRow.sources.some(one => (one.address === UNREG || one.title === "Unregistered") && !one.private), JSON.stringify(replyRow.sources));

  const { pane, request } = await aboutLine(Object.assign(lab, { notes }), "unreg-below", OPEN);
  const placed = await lab.send(request);
  await lab.ends(placed, 15_000);
  assert.deepEqual(lab.state(placed), ["answered", null]);
  assert.equal(lab.kept(placed)?.state, "placed", JSON.stringify(lab.kept(placed)));
  assert.match(pane.text, /Below 6260/);
  const belowRow = lab.orbit.me.get(readings, readingOf(placed.ask.request))!;
  assert.ok(belowRow.sources.some(one => (one.address === UNREG || one.title === "Unregistered") && !one.private), JSON.stringify(belowRow.sources));
});

test("a private unregistered note stays blocked and out of the sources in a team shared answer", { tags: ["alphaino.answer-sources", "context.privacy"] }, async t => {
  const PRIV = "Private/HiddenUnreg.md", UNREG = "Notes/SharedUnregistered.md";
  const { lab } = await openRealGuardLab(t, true, [], {
    [PRIV]: "# Hidden\n\nTop secret unregistered 9999.\n",
    [UNREG]: "# SharedUnregistered\n\nOrdinary unregistered body 5150.\n",
  });
  const { file: open } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: OPEN }))).out;
  const words = "Read what you can";
  const { comment } = (await lab.soon(lab.orbit.me.call(createComment, { on: { item: open }, text: words }))).out;
  let turns = 0;
  lab.door.play = sent => {
    if (++turns === 1) {
      sent.bytes(piece([
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: PRIV } } } },
        { functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: UNREG } } } },
      ]));
      return sent.end();
    }
    assert.doesNotMatch(sent.event.body, /Top secret unregistered 9999/);
    assert.match(sent.event.body, /Ordinary unregistered body 5150/);
    sent.say("Only shared 5150.");
    sent.end();
  };
  const sent = await lab.send(lab.request({ key: comment, words, about: [about(comment)] }));
  await lab.ends(sent, 15_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  const row = lab.orbit.me.get(readings, readingOf(sent.ask.request))!;
  assert.ok(row.sources.some(one => one.title === "SharedUnregistered" && !one.private), JSON.stringify(row.sources));
  assert.ok(!row.sources.some(one => one.title.includes("Hidden") || one.address.includes("Hidden")), JSON.stringify(row.sources));

  const hiddenPath = "Notes/ClassifiedUnreg.md";
  const classifierLab = await openRealGuardLab(t, true, [privacyPart(new Set([hiddenPath]))], {
    [hiddenPath]: "# Classified\n\nClassifier secret 7777.\n",
  }).then(one => one.lab);
  const { file: open2 } = (await classifierLab.soon(classifierLab.orbit.me.call(ensureFile, { path: OPEN }))).out;
  const { comment: comment2 } = (await classifierLab.soon(classifierLab.orbit.me.call(createComment, { on: { item: open2 }, text: words }))).out;
  let cTurns = 0;
  classifierLab.door.play = s => {
    if (++cTurns === 1) {
      s.bytes(piece([{ functionCall: { name: "read", args: { operation: "docmodel.get", input: { file: hiddenPath } } } }]));
      return s.end();
    }
    s.say("SHOULD_NOT_SEND");
    return s.end();
  };
  const sent2 = await classifierLab.send(classifierLab.request({ key: comment2, words, about: [about(comment2)] }));
  await classifierLab.ends(sent2, 15_000);
  assert.equal(classifierLab.state(sent2)[0], "failed", "a classifier-private unregistered note still taints a shared answer");
  assert.equal(cTurns, 1, "no second turn reaches the model after reading a classifier-private note");
});
