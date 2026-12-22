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
  const failure = new assert.AssertionError({ message, operator: "everyCrash" });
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

  const endAt = async ({ stage, matches, total }) => {
    const { world, point, writes } = await cutAt({ start, run, wants: write => (matches(write) ? stage : null) });
    const verifyPoint = async () => {
      const place = `${stage} ${quoted(point.operation)} (write ${point.number}${total ? ` of ${total}` : ""})`;
      await verify(world, { ...point, writes: total ?? point.number }, `When the program ends ${place}`, `${stage} ${point.operation}`);
    };
    return { world, point, writes, verifyPoint };
  };

  if (replay !== undefined) {
    const { stage, label } = parsedReplay(replay);
    const { world, point, writes, verifyPoint } = await endAt({ stage, matches: write => write.label === label && (stage !== "inside" || write.canTear) });
    if (!point) {
      await world.dispose?.();
      const known = writes.find(write => write.label === label);
      if (known) throw new Error(`${quoted(label)} happens in one step, so nothing can end inside it`);
      throw new Error(`The run no longer does ${quoted(label)}, so this replay tests nothing. Its writes:\n${writes.map(write => `  ${write.label}`).join("\n")}`);
    }
    await verifyPoint();
    return { points: 1, writes: point.number };
  }

  const whole = await cutAt({ start, run });
  const { writes } = whole;
  const total = writes.length;
  if (!total) throw new Error("The run wrote nothing, so there is no point at which a crash could matter");
  await verify(whole.world, { stage: null, operation: null, number: 0, writes: total }, "Without a crash, after a plain restart,", null);

  const points = [
    { stage: "before", number: 1 },
    ...writes.flatMap(({ canTear }, index) => stages.filter(stage => stage !== "inside" || canTear).map(stage => ({ stage, number: index + 1 }))),
  ];
  for (const { stage, number } of points) {
    const wanted = writes[number - 1].label;
    const { point, writes: seen, verifyPoint } = await endAt({ stage, matches: write => write.number === number, total });
    if (!point || point.operation !== wanted) {
      throw new Error(`The run is not repeatable: its write ${number} was ${quoted(wanted)} and is now ${quoted(seen[number - 1]?.label ?? "missing")}. Take the time, timers and random values from the program.`);
    }
    await verifyPoint();
  }
  return { points: points.length, writes: total };
}

function parsedReplay(replay) {
  const parts = POINT.exec(replay);
  if (!parts) throw new Error(`A replay names a stage and a write, for example "inside writeFile notes/a.md", not ${quoted(replay)}`);
  return { stage: parts[1], label: parts[2] };
}
