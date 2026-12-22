import assert from "node:assert/strict";

import { createProgram } from "./program.mjs";

export const CRASH_STAGES = Object.freeze(["before", "inside", "after"]);
const POINT = /^(before|inside|after) (.+)$/s;
const quoted = value => JSON.stringify(value);
const gateOf = world => world.gate ?? world.disk.gate;

function failureOf({ error, where, replay }) {
  const message = [
    `${where}: ${error?.message ?? error}`,
    ...(replay ? ["", "To keep this point as a fixed test, pass everyCrash() this option:", `replay: ${quoted(replay)},`] : []),
  ].join("\n");
  const failure = new assert.AssertionError({ message, actual: error?.actual, expected: error?.expected, operator: error?.operator ?? "everyCrash" });
  failure.cause = error;
  failure.replay = replay ?? null;
  return failure;
}

async function cutAt({ start, run, wants }) {
  const world = await start();
  const gate = gateOf(world);
  const writes = [];
  let point = null;
  gate.cutWith((entry, { canTear }) => {
    if (!entry.write || point) return null;
    writes.push({ label: entry.label, canTear });
    const stage = wants?.({ label: entry.label, number: writes.length, canTear }) ?? null;
    if (stage) point = { stage, operation: entry.label, number: writes.length };
    return stage;
  });
  const ended = new Promise(resolve => gate.program.endings.add(() => resolve("ended")));
  const done = Promise.resolve().then(() => run(world)).then(() => "done");
  await (world.clock ? world.clock.until(Promise.race([done, ended])) : Promise.race([done, ended]));
  gate.cutWith(null);
  done.catch(() => {});
  await world.clock?.settle();
  return { world, writes, point };
}

export async function everyCrash({ files, start = () => createProgram({ files }), run, check, replay, stages = ["inside", "after"] }) {
  for (const stage of stages) if (!CRASH_STAGES.includes(stage)) throw new Error(`A program ends before, inside or after a write, not ${quoted(stage)}`);
  const verify = async (world, crash, where, point) => {
    try {
      await world.restart();
      const checked = Promise.resolve().then(() => check(world, crash));
      await (world.clock ? world.clock.until(checked) : checked);
    } catch (error) {
      throw failureOf({ error, where, replay: point });
    } finally {
      await world.dispose?.();
    }
  };

  const whole = await cutAt({ start, run });
  const { writes } = whole;
  const total = writes.length;
  if (replay === undefined) {
    if (!total) throw new Error("The run wrote nothing, so there is no point at which a crash could matter");
    await verify(whole.world, { stage: null, operation: null, number: 0, writes: total }, "Without a crash, after a plain restart,", null);
  } else {
    await whole.world.dispose?.();
  }

  const points = replay === undefined
    ? [
      { stage: "before", number: 1 },
      ...writes.flatMap(({ canTear }, index) => stages.filter(stage => stage !== "inside" || canTear).map(stage => ({ stage, number: index + 1 }))),
    ]
    : [pointOf(replay, writes)];

  for (const { stage, number } of points) {
    const wanted = writes[number - 1].label;
    const { world, point, writes: seen } = await cutAt({ start, run, wants: write => (write.number === number ? stage : null) });
    if (!point || point.operation !== wanted) {
      throw new Error(`The run is not repeatable: its write ${number} was ${quoted(wanted)} and is now ${quoted(seen[number - 1]?.label ?? "missing")}. Take the time, timers and random values from the program.`);
    }
    await verify(world, { ...point, writes: total }, `When the program ends ${stage} ${quoted(wanted)} (write ${number} of ${total})`, `${stage} ${wanted}`);
  }
  return { points: points.length, writes: total };
}

function pointOf(replay, writes) {
  const parts = POINT.exec(replay);
  if (!parts) throw new Error(`A replay names a stage and a write, for example "inside writeFile notes/a.md", not ${quoted(replay)}`);
  const [, stage, label] = parts;
  const index = writes.findIndex(write => write.label === label);
  if (index < 0) throw new Error(`The run no longer does ${quoted(label)}, so this replay tests nothing. Its writes:\n${writes.map(write => `  ${write.label}`).join("\n")}`);
  if (stage === "inside" && !writes[index].canTear) throw new Error(`${quoted(label)} happens in one step, so nothing can end inside it`);
  return { stage, number: index + 1 };
}
