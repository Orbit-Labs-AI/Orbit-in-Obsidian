import assert from "node:assert/strict";
import { test } from "node:test";
import { alphainoModule, undoRun } from "../../../src/contracts/alphaino.ts";
import { getBlocks, keepIntent, patchNote } from "../../../src/contracts/docmodel.ts";
import { plans, steps, toolModule, undoSteps, type Steps } from "../../../src/contracts/tool.ts";
import { agentEntry, contract, undo, type Context } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { belowAnswer } from "../../../src/contracts/agent.ts";
import { add, drive, notes, rename, stamp, start, words } from "../../kernel/review/desk.ts";
import { domHost } from "../../ui/dom-host.ts";
import { DELTA, deskWithRuns } from "../docmodel/desk.ts";

test("tool.undo-steps skips changes already undone from history, preserves later edits and redoes cleanly", { tags: ["alphaino.undo-run"] }, async t => {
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
    const third = (await world.finish(device.orbit.me.call(add, { title: "Gamma" }))).out.id;
    for (let i = 0; i < 300; i++) await world.finish(device.orbit.me.call(rename, { id: first, title: `Before ${i}` }));
    const firstRev = device.orbit.me.get(notes, first)!.$.revision;
    const secondRev = device.orbit.me.get(notes, second)!.$.revision;
    const thirdRev = device.orbit.me.get(notes, third)!.$.revision;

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
        { operation: rename.id, input: { id: third, title: "Gamma by agent" }, expect: [thirdRev] },
      ],
    }, context.signal));
    assert.equal(became.state, "done");
    assert.equal(device.orbit.me.get(notes, first)?.title, "Alpha by agent");
    assert.equal(device.orbit.me.get(notes, second)?.title, "Beta by agent");

    await world.finish(device.orbit.me.call(rename, { id: first, title: "Alpha edited by person" }));
    const act = device.orbit.me.get(plans, became.plan)!.steps[2]!.act!;
    await world.finish(device.orbit.me.call(undo, { act }, { press: device.orbit.press() }));
    assert.equal(device.orbit.me.get(notes, third)?.title, "Gamma");

    const history = t.mock.method(device.orbit.store, "past");
    const undone = await world.finish(device.orbit.me.call(undoSteps, { request: "request:r1" as never }, { press: device.orbit.press() }));
    assert.equal(history.mock.calls.filter(call => call.arguments[0].records).length, 1, "one page covers the plan without reading 300 older changes");
    assert.equal(undone.out.back, 1);
    assert.deepEqual(undone.out.stayed.map(({ step, why }) => [step, why]), [[1, "changed"]]);
    assert.equal(device.orbit.me.get(plans, became.plan)!.steps[2]!.state, "taken-back");
    assert.equal(device.orbit.me.get(notes, third)?.title, "Gamma");
    assert.equal(device.orbit.me.get(notes, first)?.title, "Alpha edited by person");
    assert.equal(device.orbit.me.get(notes, second)?.title, "Beta");

    const idempotent = await world.finish(device.orbit.me.call(undoSteps, { plan: became.plan }, { press: device.orbit.press() }));
    assert.equal(idempotent.out.back, 0);
    assert.equal(idempotent.out.stayed.length, 1);
    assert.equal(device.orbit.me.get(notes, second)?.title, "Beta");

    const redone = await world.finish(device.orbit.me.call(undoSteps, { plan: became.plan, again: true }, { press: device.orbit.press() }));
    assert.equal(redone.out.back, 2);
    assert.equal(device.orbit.me.get(notes, third)?.title, "Gamma by agent");
    assert.equal(device.orbit.me.get(notes, second)?.title, "Beta by agent");

    const undoneAgain = await world.finish(device.orbit.me.call(undoSteps, { plan: became.plan }, { press: device.orbit.press() }));
    assert.equal(undoneAgain.out.back, 2);
    assert.equal(device.orbit.me.get(notes, third)?.title, "Gamma");
    assert.equal(device.orbit.me.get(notes, second)?.title, "Beta");

    const alphainoPart = modules.find(({ of }) => of.id === alphainoModule.id);
    assert.ok(alphainoPart?.of.operations?.undoRun === undoRun);
  } finally {
    await device.close();
  }
});

test("tool.rewrite-warning marks large note rewrites and Undo restores the exact note", { tags: ["tool.rewrite-warning", "alphaino.undo-run"] }, async () => {
  const part = modules.find(({ of }) => of === toolModule)!;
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

test("tool.undo-steps for a request only reverses finished plans and leaves a waiting plan's completed step intact", { tags: ["tool.changes", "alphaino.undo-run"] }, async () => {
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

    const existing = (await world.finish(device.orbit.me.call(add, { title: "Existing" }))).out.id;
    const existingRev = device.orbit.me.get(notes, existing)!.$.revision;
    const run = await world.finish(context.work.run({ lane: "now", signal: context.signal }, async from =>
      context.use(agentEntry).open({
        agent: { id: "alphaino", model: "test-model", session: "s1" },
        from,
        signal: context.signal,
        bounds: () => ({ yes: true }),
      })));

    const first = await world.finish(entry.run({
      run,
      on: "request:r-bound" as never,
      key: "plan-finished",
      steps: [{ operation: add.id, input: { title: "Finished note" } }],
    }, context.signal));
    assert.equal(first.state, "done");

    const belowFound = Promise.withResolvers<any>();
    const offBelow = device.orbit.me.items(belowAnswer, items => { const mine = items.find(i => i.id === "tool.changes"); if (mine) belowFound.resolve(mine.load()); });
    const belowCode = await world.finish(belowFound.promise);
    offBelow();

    const waitingWork = entry.run({
      run,
      on: "request:r-bound" as never,
      key: "plan-waiting",
      steps: [
        { operation: rename.id, input: { id: existing, title: "Renamed while waiting" }, expect: [existingRev] },
        { operation: stamp.id, input: { id: existing } },
      ],
    }, context.signal);
    waitingWork.catch(() => undefined);
    await world.run(world.now + 500);

    const waitingPlan = [...device.orbit.me.all(plans)].find(p => p.state === "waits");
    assert.ok(waitingPlan, "second plan should be waiting on approval");
    assert.equal(device.orbit.me.get(notes, existing)?.title, "Renamed while waiting");
    const ui = domHost();
    const el = ui.win.document.createElement("div");
    try {
      await belowCode.draw({
        el, host: ui.host, signal: ui.life.signal, input: { request: "request:r-bound" }, title() {}, close() {}, pressed: () => device.orbit.press(),
      }, device.orbit.stay(device.orbit.me, ui.life.signal));
      await world.run(world.now + 200);
      ui.flushFrames();
      for (const toggle of el.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]')) { toggle.click(); await Promise.resolve(); ui.flushFrames(); }
      await Promise.resolve(); ui.flushFrames();
      const undoBtn = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Take back this change");
      assert.ok(undoBtn, `expected 'Take back this change' button for 1 finished edit, got: ${el.textContent}`);
      undoBtn.click();
      await world.run(world.now + 500);
      ui.flushFrames();
    } finally {
      ui.dispose();
    }
    assert.equal(device.orbit.me.get(notes, existing)?.title, "Renamed while waiting", "waiting plan rename stays intact after UI Undo");
    assert.deepEqual([...device.orbit.me.all(notes)].map(n => n.title), ["Renamed while waiting"]);
  } finally {
    await device.close();
  }
});
