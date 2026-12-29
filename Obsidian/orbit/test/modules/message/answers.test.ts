import assert from "node:assert/strict";
import { test } from "node:test";
import { accessModule } from "../../../src/contracts/access.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { BUILT_IN, stopRequest, type RequestRow } from "../../../src/contracts/agent.ts";
import { itemRules, type ItemRule } from "../../../src/contracts/comment-items.ts";
import { commentModule, createComment } from "../../../src/contracts/comment.ts";
import { decisionModule } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { inboxModule } from "../../../src/contracts/inbox.ts";
import { createMessage, messageModule, messages, withdrawMessage, type MessageKey } from "../../../src/contracts/message.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import type { Module, Operation, Options, Speaker } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { activeRequestsFor } from "../../../src/modules/message/asking.ts";
import { World } from "../../kit/world/world.ts";
import { Bench } from "../agent/bench.ts";
import { documentEntry, VaultDevice as BaseVaultDevice } from "../document/harness.ts";

const extraModules: readonly Module[] = [
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
  { of: commentModule, load: () => import("../../../src/modules/comment/index.ts") },
  ...modules.filter(one => one.of === accessModule || one.of.id === messageModule.id),
];

class VaultDevice extends BaseVaultDevice {
  constructor(world: World, person = "ada") {
    super(world, extraModules, person);
  }
}

function callers(device: VaultDevice, world: World) {
  const run = (who: Pick<Speaker, "call">) => async <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(who.call(op, input, op.agent === "never" ? { press: device.orbit.press(), ...options } : options));
  return {
    me: run(device.orbit.me),
    agent: (id: string) => run(device.orbit.as({ person: device.person, agent: { id } }, "agent")),
  };
}

test("message.answers: concernOf governs item discussions; unauthorized agents always get missing (never private)", { tags: ["message.board", "message.agent-reads", "message.withdraw"] }, async t => {
  const world = new World(901);
  const device = new VaultDevice(world, "ada");
  const orbit = await device.open();
  t.after(() => device.close());

  let loadRule: (() => Promise<ItemRule>) | undefined;
  let rule: ItemRule | undefined;
  const stop = orbit.me.items(itemRules, items => {
    const found = items.find(one => one.data.kind === "message");
    if (found?.code) rule = found.code;
    else if (found) loadRule = () => found.load();
  });
  t.after(stop);
  await world.run();
  if (!rule && loadRule) rule = await world.finish(loadRule());
  assert.ok(rule, "message module registers message.answers on comment.items");

  const { me, agent } = callers(device, world);
  const pi = agent("pi"), scout = agent("scout");
  const { out: { message: m1 } } = await me(createMessage, {
    to: [{ to: "agent", person: "ada", agent: "pi" }],
    title: "For Pi only",
    text: "Check the dock.",
  });

  const meStay = orbit.stay(orbit.me, t.signal);
  const piStay = orbit.stay(orbit.as({ person: "ada", agent: { id: "pi" } }, "agent"), t.signal);
  const scoutStay = orbit.stay(orbit.as({ person: "ada", agent: { id: "scout" } }, "agent"), t.signal);

  assert.deepEqual(rule.of(m1, meStay), { is: "open", private: false });
  assert.deepEqual(rule.of(m1, piStay), { is: "open", private: false });
  assert.deepEqual(rule.of(m1, scoutStay), { is: "missing" });
  assert.deepEqual(rule.of("message:never-existed" as MessageKey, meStay), { is: "missing" });

  await assert.rejects(() => scout(createComment, { on: { item: m1 }, text: "Sneaking in" }), (err: unknown) => {
    const code = (err as { code?: string })?.code;
    assert.ok(code === "missing" || code === "private", `unexpected refusal: ${String(code)}`);
    return true;
  });

  const row = orbit.me.get(messages, m1)!;
  await me(withdrawMessage, { message: m1 }, { expect: row.$.revision });

  assert.deepEqual(rule.of(m1, meStay), { is: "deleted" });
  assert.deepEqual(rule.of(m1, piStay), { is: "deleted" });
  assert.deepEqual(rule.of(m1, scoutStay), { is: "missing" });
});

for (const author of ["person", "agent"]) test(`message.withdraw by the ${author} stops the working request and aborts its run`, { tags: ["message.withdraw", "message.waiting", "agent.stop"] }, async t => {
  const bench = new Bench({ more: [documentEntry, ...extraModules] });
  bench.program.work = ({ signal }) => new Promise(resolve => signal.addEventListener("abort", () => resolve(null), { once: true }));
  await bench.open();
  t.after(() => bench.device.close());

  const writer = author === "person" ? bench.orbit.me : bench.orbit.as({ person: "ada", agent: { id: "pi" } }, "agent");
  const text = "Check the dock.";
  const { out: { message } } = await bench.soon(writer.call(createMessage, {
    to: [{ to: "agent", person: "ada", agent: BUILT_IN }], text,
  }));
  const { revision } = bench.orbit.me.get(messages, message)!.$;
  if (author === "agent") {
    await assert.rejects(
      bench.send(bench.request({
        about: [{ on: { to: "item", item: message }, seen: revision, words: text, why: "here" }],
      })),
      /cannot: rule/,
    );
  }
  const about = author === "person"
    ? ([{ on: { to: "item" as const, item: message }, seen: revision, words: text, why: "here" as const }] as const)
    : await (async () => {
        const { out: { comment } } = await bench.soon(bench.orbit.me.call(createComment, { on: { item: message }, text: "Follow up" }));
        return [
          { on: { to: "item" as const, item: comment }, seen: null, words: null, why: "here" as const },
          { on: { to: "item" as const, item: message }, seen: null, words: null, why: "here" as const },
        ] as const;
      })();
  const { ask: { request } } = await bench.send(bench.request({ about }));
  const bob = bench.orbit.as({ person: "bob" }, "window");
  await assert.rejects(bench.soon(bob.call(stopRequest, { request }, { expect: bench.row(request)!.$.revision })), { code: "not-trusted" });
  assert.equal(bench.row(request)?.state, "working");
  const { signal } = bench.program.runs[0]!;
  assert.equal(signal.aborted, false);

  await bench.soon(writer.call(withdrawMessage, { message }, { expect: revision }));
  assert.equal(bench.row(request)?.state, "stopped");
  assert.equal(signal.aborted, true);
});

test("message.asking: activeRequestsFor selects waiting and working requests on the withdrawn message", { tags: ["message.waiting", "message.withdraw"] }, () => {
  const mk = (id: string, state: RequestRow["state"], on: readonly string[]): RequestRow => ({
    request: `request:${id}`,
    state,
    on,
    digest: "d",
    until: "2026-12-30T00:00:00.000Z",
    session: "s",
    $: { revision: "r", open: [], made: { act: "a", n: 1, device: "d", at: "2026-12-29T00:00:00.000Z" } },
  } as unknown as RequestRow);
  const target = "message:m1" as MessageKey;
  const picked = activeRequestsFor([
    mk("r0", "waiting", [target]),
    mk("r1", "working", [target]),
    mk("r2", "publishing", [target]),
    mk("r3", "answered", [target]),
    mk("r4", "stopped", [target]),
    mk("r5", "working", ["message:other"]),
  ], target);
  assert.deepEqual(picked.map(r => r.request), ["request:r0", "request:r1"]);
});
