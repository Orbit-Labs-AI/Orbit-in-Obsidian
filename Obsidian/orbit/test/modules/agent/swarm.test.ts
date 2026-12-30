import assert from "node:assert/strict";
import { test } from "node:test";
import { atOnce, crewRefusals, listParts, startPart, stopPart, swarmDialog, swarmParts, updatePart, type CostRecord, type PartWorker, type PartWork } from "../../../src/contracts/crew.ts";
import { collaborationPages } from "../../../src/modules/config/collaboration-pages.ts";
import { drawSwarm, partRows } from "../../../src/modules/agent/swarm-view.ts";
import { domHost } from "../../ui/dom-host.ts";
import { endsOf, resumeRefusal } from "../../../src/modules/agent/swarm.ts";
import { digest, Refusal } from "../../../src/kernel/index.ts";
import { Bench, reply } from "./bench.ts";

const assignment = (title: string, agent = "local") => ({ title, prompt: title, agent });
const usage = (amount: number, scope: CostRecord["scope"] = "turn"): CostRecord => ({
  amount, inputTokens: amount, outputTokens: amount, cacheReadTokens: 0, currency: "USD", cumulative: true, source: "reported", scope,
});
const refused = (code: string) => (e: unknown) => e instanceof Refusal && e.code === code;
const local = (bench: Bench, work: PartWorker["work"]) => {
  Object.assign(bench.program, { participants: () => new Map([["local", { owner: "ada", permits: () => true, work }]]) });
};

test("only explicitly admitted local parts run; retries, refusal and nested cost yield one answer", { tags: ["agent.swarm", "agent.progress"] }, async t => {
  const bench = await new Bench().open();
  t.after(() => bench.device.close());
  const seen: string[] = [];
  let failure: unknown;
  local(bench, async part => {
    seen.push(part.prompt);
    if (part.depth === 1 && part.prompt === "one") {
      await part.start(assignment("nested"), "nested");
      return { text: "One", cost: usage(4, "subtree") };
    }
    if (part.depth === 2) {
      await assert.rejects(part.start(assignment("third"), "third"), refused("depth-limit"));
      return { text: "Two", cost: usage(2) };
    }
    throw new Refusal("not-allowed", "refused");
  });
  bench.program.work = async handoff => {
    try {
      const crew = handoff.crew!;
      await assert.rejects(crew.start(assignment("outside", "missing"), "missing"), refused("program-missing"));
      const first = await crew.start(assignment("one"), "one");
      assert.equal((await crew.start(assignment("one"), "one")).part, first.part);
      await crew.start(assignment("refused"), "refused");
      const text = await crew.join("Answer");
      await handoff.publish(signal => bench.program.context.work.run({ lane: "now", signal }, async caller =>
        (await caller.call(reply, { of: handoff.request, text }, { key: handoff.request + "/reply", signal })).out.reply));
    } catch (e) { failure = e; }
    return null;
  };
  const root = (await bench.send()).ask.request;
  await bench.pass();
  if (failure) throw failure;
  assert.deepEqual(seen.sort(), ["nested", "one", "refused"]);
  assert.deepEqual(bench.replies().map(r => r.text), ["Answer\n\nOne\n\nTwo"]);
  const { out } = await bench.soon(bench.orbit.me.call(listParts, { root }));
  assert.equal(out.totalCost?.amount, 4);
  assert.equal(out.parts.filter(p => p.state === "failed").length, 1);
  assert.equal(out.active, 0);

  const { host, life, win, flushFrames, dispose, errors } = domHost();
  t.after(dispose);
  const el = win.document.createElement("div");
  await drawSwarm(() => host)({
    el, signal: life.signal, input: { request: root }, title() {}, close() {}, pressed: () => bench.orbit.press(),
  }, bench.orbit.stay(bench.orbit.me, life.signal));
  await bench.pass();
  flushFrames();
  for (const part of out.parts) assert.ok(el.textContent?.includes(part.title), part.title);
  assert.doesNotMatch(el.textContent ?? "", /Stop all|全部停止/);
  assert.deepEqual(errors, []);
});

test("one owner stops a branch including waiting work, then stops the request; depth and fanout are bounded", { tags: ["agent.swarm", "agent.stop"] }, async t => {
  const bench = await new Bench().open();
  t.after(() => bench.device.close());
  const started: PartWork[] = [];
  local(bench, part => {
    started.push(part);
    return new Promise(resolve => part.signal.addEventListener("abort", () => resolve({ text: "late" }), { once: true }));
  });
  bench.program.work = () => new Promise(() => {});
  const root = (await bench.send()).ask.request;
  const crew = bench.program.runs[0]!.crew!;
  const first = await bench.soon(crew.start(assignment("one"), "one"));
  await bench.soon(crew.start(assignment("two"), "two"));
  await bench.soon(started[0]!.start(assignment("child"), "child"));
  for (let i = 3; i < 12; i++) await bench.soon(crew.start(assignment("next"), "slot-" + i));
  await assert.rejects(bench.soon(crew.start(assignment("overflow"), "overflow")), refused("parts-limit"));
  assert.equal(started.length, atOnce.normal);
  assert.match(atOnce.name.en, /Swarm subtasks/);
  assert.match(atOnce.name.zh, /Swarm 子任务/);
  assert.match(atOnce.what.en, /all requests together/i);
  assert.match(atOnce.what.zh, /所有请求合计/);
  const other = bench.orbit.as({ person: "lin" }, "automatic");
  await assert.rejects(bench.soon(other.call(startPart, { root, parent: root, ...assignment("denied") })), Refusal);
  await bench.soon(bench.orbit.me.call(stopPart, { part: first.part }, { press: bench.orbit.press() }));
  assert.equal(started[0]!.signal.aborted, true);
  assert.equal(started.some(p => p.prompt === "child"), false);
  await bench.soon(bench.port().stop(root));
  assert.ok(started.every(p => p.signal.aborted));
  assert.equal((await bench.soon(bench.orbit.me.call(listParts, { root }))).out.active, 0);
  assert.equal(bench.replies().length, 0);
});

test("Q26 Chinese Swarm labels say Swarm rather than 分工", { tags: ["agent.swarm"] }, () => {
  for (const label of [swarmDialog.name, swarmParts.name, atOnce.name, listParts.name, startPart.name, updatePart.name, stopPart.name]) {
    assert.ok(label);
    assert.match(label.zh, /Swarm/, label.en);
    assert.doesNotMatch(label.zh, /分工/, label.en);
    assert.match(label.en, /swarm/i);
  }
  assert.match(atOnce.says.some!.zh, /Swarm/);
  assert.doesNotMatch(atOnce.says.some!.zh, /分工/);
  for (const refusal of [crewRefusals["depth-limit"], crewRefusals["not-trusted"]]) {
    assert.match(refusal.zh, /Swarm/);
    assert.doesNotMatch(refusal.zh, /分工/);
  }
  const topic = collaborationPages.flatMap(page => page.advanced ?? []).find(item => item.of?.includes("agent.at-once"));
  assert.ok(topic);
  assert.match(topic.zh, /Swarm/);
  assert.doesNotMatch(topic.zh, /分工/);

  const row = { part: "part:p1", root: "request:r1", agent: "pi", title: "Part one", state: "answered", activity: "", why: null } as unknown as Parameters<typeof partRows>[0][number];
  const folded = partRows([row], null, () => async () => {}, true) as { props: { label: readonly [string, string] } };
  assert.match(folded.props.label[0], /Swarm/);
  assert.doesNotMatch(folded.props.label[0], /分工/);
});

test("a root interrupted by the app leaving closes its working parts as interrupted and leaves waiting ones to go on", { tags: ["agent.swarm"] }, () => {
  const row = (part: string, state: string, session = "now") => ({ part, state, session, root: "r", parent: "r", request: "r", depth: 1, agent: "claude", title: "t", prompt: "p", activity: "", startedAt: "", run: null, why: null, cost: null, result: null, endedAt: null, model: null, thinking: null, place: null, name: null }) as unknown as Parameters<typeof endsOf>[0][number];
  const rows = [row("part:a", "working"), row("part:b", "waiting"), row("part:c", "publishing"), row("part:d", "working", "old")];
  assert.deepEqual(endsOf(rows, "now", "interrupted"), [
    { part: "part:a", run: `run:${digest("part:a")}`, state: "failed", why: "interrupted" },
    { part: "part:c", run: `run:${digest("part:c")}`, state: "failed", why: "interrupted" },
  ]);
  assert.deepEqual(endsOf(rows, "now", null), [{ part: "part:a", state: "stopped" }]);
});

test("a waiting part does not resume for a stopped, erased or expired request", { tags: ["agent.swarm"] }, () => {
  const until = "2026-12-30T10:00:00.000Z", now = Date.parse("2026-12-30T09:00:00.000Z");
  assert.equal(resumeRefusal({ state: "failed", until }, now), null);
  assert.equal(resumeRefusal({ state: "stopped", until }, now), "changed");
  assert.equal(resumeRefusal(undefined, now), "changed");
  assert.equal(resumeRefusal({ state: "failed", until: "2026-12-30T08:00:00.000Z" }, now), "expired");
});
