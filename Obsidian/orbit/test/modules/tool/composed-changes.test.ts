import assert from "node:assert/strict";
import { test } from "node:test";
import { config, keepOwnAppearance } from "../../../src/contracts/config.ts";
import { outside, plans, toolModule, type Outside } from "../../../src/contracts/tool.ts";
import {
  agentEntry, agree, contract, deviceSettings, implement, updateSettings, type AnyOperation, type Context, type Module,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { revertAppearanceHandler, saveAppearanceStateHandler, shareObsidianHandler } from "../../../src/modules/config/obsidian-shared.ts";
import { reversibleWrite } from "../../../src/modules/tool/steps.ts";
import { drive, start, words } from "../../kernel/review/desk.ts";

test("a program's call to the composed config.revert-appearance waits for the person and runs after Allow", { tags: ["agent.approval", "tool.programs", "config.own-appearance"] }, async () => {
  const configPart: Module = {
    of: config,
    load: async () => ({
      default: implement(config, () => ({
        operations: {
          open: async () => {},
          beginStart: () => ({ show: false, again: false, settings: [] }),
          finishStart: () => {},
          shareObsidian: shareObsidianHandler,
          saveAppearanceState: saveAppearanceStateHandler,
          revertAppearance: revertAppearanceHandler,
        },
        gives: {
          "config.setting-rows": {
            explain() { throw new Error("Unexpected setting explanation"); },
            draw() { throw new Error("Unexpected settings view"); },
          },
          "config.shared": () => {},
          "config.revert-appearance": () => {},
        },
      })),
    }),
  };
  const part = modules.find(({ of }) => of === toolModule);
  assert.ok(part, "the installed tool module owns the change path");
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry] });
  let context!: Context;
  const { world, device } = await start([part, configPart, drive(host, ctx => { context = ctx; return {}; })]);
  await device.close();
  const base = device.setup.bind(device);
  device.setup = () => ({ ...base(), workspace: { kind: "team", name: "Team" } });
  await device.open();
  for (const id of ["agent", "tool"]) await world.finish(device.orbit.part(id).start());
  const found = Promise.withResolvers<Outside>();
  const off = device.orbit.me.items(outside, ([item]) => { if (item) found.resolve(item.load()); });
  const hub = await world.finish(found.promise);
  off();
  const me = device.orbit.me;
  await world.finish(me.call(updateSettings, { set: { [keepOwnAppearance.id]: true }, for: "device" }));
  assert.equal(me.setting(keepOwnAppearance), true);

  const seen = me.get(deviceSettings, "config")!.$.revision;
  const pending = hub.take(
    { way: "program", agent: "mcp-outside", session: "mcp:composed" },
    { operation: "config.revert-appearance", input: {}, key: "revert-once", expect: [seen] },
    context.signal,
  );
  await world.run(world.now + 500);
  const waiting = [...me.all(plans)].find(row => row.state === "waits");
  assert.ok(waiting, "a composed change with a device write waits for the person");
  assert.deepEqual(waiting.steps.map(step => step.because), [["irreversible"]]);
  assert.equal(me.setting(keepOwnAppearance), true);
  const asked = [waiting.question, ...waiting.steps.flatMap(step => step.question ? [step.question] : [])]
    .filter((key): key is NonNullable<typeof key> => key !== null);
  const pressed = await world.finish(me.call(agree, { questions: asked }, { press: device.orbit.press() }));
  assert.ok(pressed.out.answers.every(answer => answer.status === "approved"));
  const reply = await world.finish(pending);
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.equal(me.setting(keepOwnAppearance), false);
  assert.equal([...me.all(plans)].find(row => row.plan === waiting.plan)?.state, "done");
});

test("among the writes open to agents in real contracts, only config.revert-appearance composes a change that is not a plain write", { tags: ["agent.approval"] }, () => {
  const open = modules.flatMap(({ of }) => Object.values(of.operations ?? {}))
    .filter(op => op.agent === "may" && op.does === "write" && !op.silent);
  assert.ok(open.length > 100, `expected over 100 agent-open writes, got ${open.length}`);
  const plain = (op: AnyOperation): boolean => op.does === "write" && op.writes.every(rule => rule.place !== "device");
  const composed = open.filter(op => plain(op) && !reversibleWrite(op)).map(op => op.id).sort();
  assert.deepEqual(composed, ["config.revert-appearance"]);
  assert.equal(reversibleWrite(config.operations.revertAppearance!), false);
  for (const id of ["task.create", "board.move-card", "project.move-folder", "project.update"]) {
    const op = open.find(one => one.id === id);
    assert.ok(op && reversibleWrite(op), `${id} must still go ahead`);
  }
});
