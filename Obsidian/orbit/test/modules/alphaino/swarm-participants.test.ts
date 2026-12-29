import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILT_IN, drivers, type Driver, type DriverData } from "../../../src/contracts/agent.ts";
import { atOnce, crewLimits, listParts, startPart, stopPart, swarmParts, type Assignment, type PartKey } from "../../../src/contracts/crew.ts";
import { plans, toolModule } from "../../../src/contracts/tool.ts";
import { Refusal, type Item, type Module } from "../../../src/kernel/index.ts";
import type { RequestKey } from "../../../src/contracts/mention.ts";
import { piece } from "./door.ts";
import { Lab } from "./lab.ts";

const toolPart: Module = { of: toolModule, load: () => import("../../../src/modules/tool/index.ts") };
/** A lab whose agent has tools, as every request that may hand out a part has. */
async function openLab(t: { after(close: () => unknown): void }): Promise<Lab> {
  const lab = new Lab({ more: [toolPart] });
  await lab.open();
  lab.orbit.me.live(plans, {}, () => undefined);
  t.after(() => lab.device.close());
  return lab;
}

const refused = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code;
const brief = (key: string, prompt = `Count the buoys of ${key}.`) => ({ key, title: `Part ${key}`, prompt });
const call = (key: string, prompt?: string) => ({ functionCall: { name: "swarm", args: brief(key, prompt) } });
const part = (key: string, prompt?: string): Assignment => ({ agent: BUILT_IN, title: `Part ${key}`, prompt: prompt ?? `Count the buoys of ${key}.` });
const rowsOf = (lab: Lab, root: string) => [...lab.orbit.me.all(swarmParts)].filter(row => row.root === root);
const rowOf = (lab: Lab, part: PartKey) => lab.orbit.me.get(swarmParts, part);
/** The run of the request opens the door before any part does. */
const isRoot = (lab: Lab, answer: { readonly input: { readonly request: string } }) => answer === lab.door.opened[0];

test("the built-in agent hands a part to a worker of its own, and the swarm joins its answer and its cost", { tags: ["agent.swarm", "alphaino.program"] }, async t => {
  const lab = await openLab(t);
  const bodies: string[] = [], rootBodies: string[] = [];
  let turns = 0;
  lab.door.play = sent => {
    if (!isRoot(lab, sent.answer)) {
      bodies.push(sent.event.body);
      sent.say("Seven buoys.");
      return sent.end();
    }
    rootBodies.push(sent.event.body);
    if (++turns === 1) {
      sent.bytes(piece([call("buoys", "How many buoys float in the harbour? Answer with the number alone.")]));
      return sent.end();
    }
    sent.say("The part answered.");
    sent.end();
  };
  const sent = await lab.ask(), root = sent.ask.request;
  await lab.ends(sent, 15_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  assert.equal(turns, 2);
  const answer = lab.said().map(one => one.text).join("\n");
  assert.match(answer, /The part answered\./);
  assert.match(answer, /Seven buoys\./, JSON.stringify({ rows: rowsOf(lab, root), tool: rootBodies[1]?.slice(-1500) }));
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
  assert.deepEqual(lab.state(sent), ["answered", null]);
  const answer = lab.said().map(one => one.text).join("\n");
  for (const line of ["Root done.", "One done.", "Two done."]) assert.match(answer, new RegExp(line.replace(".", "\\.")));
  assert.deepEqual(rowsOf(lab, root).map(row => [row.depth, row.state, row.result]), [[1, "answered", "One done."], [2, "answered", "Two done."]]);
});

test("stopping a part ends its worker at once, and the answer keeps what the other parts said", { tags: ["agent.swarm", "agent.stop", "alphaino.program"] }, async t => {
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
  assert.equal(opened.input.signal.aborted, true, "the worker of a stopped part ends at once");
  assert.equal(rowOf(lab, slow.part)?.state, "stopped");
  await lab.ends(sent, 15_000);
  assert.deepEqual(lab.state(sent), ["answered", null]);
  const answer = lab.said().map(one => one.text).join("\n");
  assert.match(answer, /Root done\./);
  assert.match(answer, /Seven buoys\./);
  assert.doesNotMatch(answer, /Wait for the tide/);
  assert.equal((await lab.soon(lab.orbit.me.call(listParts, { root }))).out.active, 0);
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
  assert.equal(rowOf(lab, row!.part)?.state, "stopped");
  assert.equal((await lab.soon(lab.orbit.me.call(listParts, { root }))).out.active, 0);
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

  const items: Item<DriverData, Driver>[] = [];
  lab.orbit.me.items(drivers, all => { items.splice(0, items.length, ...all); });
  await lab.pass();
  const program = await items.find(one => one.data.agent === BUILT_IN)!.load();
  const own = program.participants!(lab.request().ask);
  assert.deepEqual([...own.keys()], [BUILT_IN]);
  const worker = own.get(BUILT_IN)!;
  assert.equal(worker.owner, "ada");
  assert.equal(worker.permits(part("one")), true);
  assert.equal(worker.permits({ ...part("one"), agent: "claude" }), false);
  assert.equal(worker.permits({ ...part("one"), prompt: "   " }), false);
  assert.equal(worker.permits({ ...part("one"), title: "" }), false);
  assert.equal(worker.permits({ ...part("one"), prompt: "Count\u0000 the buoys" }), false);
  assert.equal(program.participants!(lab.request({ asker: "lin" }).ask).size, 0, "nobody else gets a part of this device");
  assert.equal(program.participants!(lab.request({ to: [{ agent: { person: "lin", agent: BUILT_IN }, wish: null }] }).ask).size, 0);
});
