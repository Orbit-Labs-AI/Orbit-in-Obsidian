import assert from "node:assert/strict";
import { test } from "node:test";
import { alphainoModule, undoRun } from "../../../src/contracts/alphaino.ts";
import { getBlocks, keepIntent, patchNote } from "../../../src/contracts/docmodel.ts";
import { plans, steps, toolModule, undoSteps, type Steps } from "../../../src/contracts/tool.ts";
import { agentEntry, contract, type Context } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { add, drive, notes, rename, start, words } from "../../kernel/review/desk.ts";
import { DELTA, deskWithRuns } from "../docmodel/desk.ts";

test("tool.undo-steps reverses changes in order, keeps later human edits, redoes cleanly, and marks large note rewrites", { tags: ["alphaino.undo-run", "tool.rewrite-warning"] }, async () => {
  const part = modules.find(({ of }) => of === toolModule)!;
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry] });
  let context!: Context;
  const { world, device } = await start([part, drive(host, ctx => { context = ctx; return {}; })]);
  await world.finish(device.orbit.part("agent").start());
  await world.finish(device.orbit.part("tool").start());

  try {
    const found = Promise.withResolvers<Steps>();
    const off = device.orbit.me.items(steps, ([item]) => { if (item) found.resolve(item.load()); });
    const entry = await world.finish(found.promise);
    off();

    const first = (await world.finish(device.orbit.me.call(add, { title: "Alpha" }))).out.id;
    const second = (await world.finish(device.orbit.me.call(add, { title: "Beta" }))).out.id;
    const firstRev = device.orbit.me.get(notes, first)!.$.revision;
    const secondRev = device.orbit.me.get(notes, second)!.$.revision;

    const run = await world.finish(context.work.run({ lane: "now", signal: context.signal }, async from =>
      context.use(agentEntry).open({
        agent: { id: "alphaino", model: "test-model", session: "s1" },
        from,
        signal: context.signal,
        bounds: () => ({ yes: true }),
      })));

    const became = await world.finish(entry.run({
      run,
      on: "request:r1" as never,
      key: "call-1",
      steps: [
        { operation: rename.id, input: { id: first, title: "Alpha by agent" }, expect: [firstRev] },
        { operation: rename.id, input: { id: second, title: "Beta by agent" }, expect: [secondRev] },
      ],
    }, context.signal));
    assert.equal(became.state, "done");
    assert.equal(device.orbit.me.get(notes, first)?.title, "Alpha by agent");
    assert.equal(device.orbit.me.get(notes, second)?.title, "Beta by agent");

    await world.finish(device.orbit.me.call(rename, { id: first, title: "Alpha edited by person" }));

    const undone = await world.finish(device.orbit.me.call(undoSteps, { request: "request:r1" as never }, { press: device.orbit.press() }));
    assert.equal(undone.out.back, 1);
    assert.equal(undone.out.stayed.length, 1);
    assert.equal(undone.out.stayed[0]?.step, 1);
    assert.equal(undone.out.stayed[0]?.why, "changed");
    assert.equal(device.orbit.me.get(notes, first)?.title, "Alpha edited by person");
    assert.equal(device.orbit.me.get(notes, second)?.title, "Beta");

    const idempotent = await world.finish(device.orbit.me.call(undoSteps, { plan: became.plan }, { press: device.orbit.press() }));
    assert.equal(idempotent.out.back, 0);
    assert.equal(device.orbit.me.get(notes, second)?.title, "Beta");

    const redone = await world.finish(device.orbit.me.call(undoSteps, { plan: became.plan, again: true }, { press: device.orbit.press() }));
    assert.equal(redone.out.back, 1);
    assert.equal(device.orbit.me.get(notes, second)?.title, "Beta by agent");

    const undoneAgain = await world.finish(device.orbit.me.call(undoSteps, { plan: became.plan }, { press: device.orbit.press() }));
    assert.equal(undoneAgain.out.back, 1);
    assert.equal(device.orbit.me.get(notes, second)?.title, "Beta");

    const alphainoPart = modules.find(({ of }) => of === alphainoModule)!;
    assert.ok(alphainoPart.of.operations?.undoRun === undoRun);
  } finally {
    await device.close();
  }

  const longLines = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1}: ${"harbour-note-".repeat(6)}`).join("\n\n");
  const { one, run } = await deskWithRuns({ [DELTA]: longLines }, [part]);
  const { speaker, stop } = run("alphaino", [getBlocks, patchNote]);
  try {
    const found = Promise.withResolvers<Steps>();
    const off = one.orbit.me.items(steps, ([item]) => { if (item) found.resolve(item.load()); });
    const entry = await one.world.finish(found.promise);
    off();

    assert.equal(speaker.may(keepIntent).yes, false, "internal docmodel.set-intent is not exposed to the agent");
    const view = await one.read({ file: DELTA });
    const edits = view.blocks.slice(0, 8).map(b => ({ do: "remove" as const, at: b.at }));

    const became = await one.world.finish(entry.run({
      run: speaker,
      on: null,
      key: "note-rewrite-1",
      steps: [{ operation: patchNote.id, input: { file: DELTA, since: view.version, edits } }],
    }, stop.signal));
    assert.equal(became.state, "done");
    const savedPlan = one.orbit.me.get(plans, became.plan)!;
    assert.ok(savedPlan.steps[0]?.rewrites, "large rewrite is marked on the recorded step");
    assert.ok(savedPlan.steps[0]!.rewrites!.lost >= 0.25);

    const backNote = await one.world.finish(one.orbit.me.call(undoSteps, { plan: became.plan }, { press: one.orbit.press() }));
    assert.equal(backNote.out.back, 1);
    assert.equal(one.pages.files.get(DELTA), longLines);
  } finally {
    stop.abort();
    await one.close();
  }
});
