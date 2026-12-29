import assert from "node:assert/strict";
import { test } from "node:test";
import { openBoard } from "../../../../src/contracts/board.ts";
import { listTeamLayouts } from "../../../../src/contracts/layout.ts";
import { guideHost, noteSeen, startTour } from "../../../../src/contracts/system-guide.ts";
import { offer, switchModule } from "../../../../src/kernel/index.ts";
import { stops, type Stop } from "../../../../src/modules/system/guide/stops.ts";
import { Tour, type Ending, type Shown } from "../../../../src/modules/system/guide/tour.ts";
import { screens, state, type Screens } from "../../../../src/ui/index.ts";
import { Life } from "../../../../src/ui/life.ts";
import { guideDevice, solo, team } from "./fixture.ts";

const ids = ["board", "inbox", "comments", "decisions"];
const said = { zh: "一处", en: "A place" };

function walk({ seen = [], closed = [], all = stops }: { readonly seen?: readonly string[]; readonly closed?: readonly string[]; readonly all?: readonly Stop[] } = {}) {
  const known = new Set(seen), shut = new Set(closed), shown: Shown[] = [], ends: [Ending, string][] = [];
  const make = () => new Tour({
    stops: all, can: ({ id }) => !shut.has(id), seen: () => known, note: ({ id }) => { known.add(id); },
    show: one => { shown.push(one); }, ended: (how, { id }) => { ends.push([how, id]); },
  });
  return { tour: make(), again: make, known, shut, ends, at: () => shown.at(-1)?.stop.id, last: () => shown.at(-1), path: () => shown.map(({ stop }) => stop.id) };
}

test("the tour goes past every stop, says how far it is and ends after the last one", { tags: ["system.interface-tour"] }, () => {
  const { tour, ends, last, path, known } = walk();
  assert.equal(tour.begin(), true);
  assert.deepEqual([last()!.at, last()!.of, last()!.back, last()!.last], [1, 4, false, false]);
  tour.next(); tour.next(); tour.next();
  assert.deepEqual([last()!.at, last()!.of, last()!.back, last()!.last], [4, 4, true, true]);
  tour.next();
  assert.deepEqual([path(), ends, [...known]], [ids, [["finished", "decisions"]], ids]);
});

test("a tour that was left goes on at the stop where it was left, and a finished one begins anew", { tags: ["system.interface-tour"] }, () => {
  const one = walk();
  one.tour.begin();
  one.tour.next();
  assert.equal(one.at(), "inbox");
  one.tour.leave();
  assert.deepEqual([one.ends, [...one.known]], [[["left", "inbox"]], ["board"]], "a stop that was left counts as not seen");
  const next = one.again();
  next.begin();
  assert.equal(one.at(), "inbox");
  next.next(); next.next(); next.next();
  assert.deepEqual(one.ends.at(-1), ["finished", "decisions"]);
  one.again().begin();
  assert.equal(one.at(), "board");
});

test("going on after new places came only visits what was not seen, and Back still reaches the others", { tags: ["system.interface-tour"] }, () => {
  const { tour, at, path, ends } = walk({ seen: ["board", "comments"] });
  tour.begin();
  tour.next();
  assert.deepEqual(path(), ["inbox", "decisions"]);
  tour.back();
  assert.equal(at(), "comments");
  tour.next();
  assert.equal(at(), "decisions");
  tour.next();
  assert.deepEqual(ends, [["finished", "decisions"]]);
});

test("a stop whose module is off is passed over, also when it is switched off while its card stands there", { tags: ["system.interface-tour"] }, () => {
  const { tour, shut, at, last, ends, known } = walk({ closed: ["inbox"] });
  tour.begin();
  assert.equal(last()!.of, 3);
  shut.add("board");
  tour.look();
  assert.deepEqual([at(), last()!.of, last()!.back, known.has("board")], ["comments", 2, false, false]);
  shut.add("comments").add("decisions");
  tour.look();
  assert.deepEqual(ends, [["finished", "comments"]]);
  assert.equal(walk({ closed: ids }).tour.begin(), false, "with nothing to show there is no tour");
});

test("the kernel says which places there are: all four alone, fewer when a module is off, and what belongs to a team only in a team", { tags: ["system.interface-tour"] }, async () => {
  const alone = await guideDevice(solo), together = await guideDevice(team);
  const status = async ({ world, orbit }: typeof alone) => (await world.finish(orbit.me.call(startTour, {}))).out;
  assert.deepEqual([await status(alone), await status(together)], [{ active: false, seen: 0, total: 4 }, { active: false, seen: 0, total: 4 }]);
  const others: Stop = { id: "others", name: said, says: said, by: listTeamLayouts };
  const can = ({ orbit }: typeof alone) => (stop: Stop) => orbit.me.may(stop.by).yes;
  assert.deepEqual([can(alone)(others), can(together)(others)], [false, true]);
  await alone.world.finish(alone.orbit.me.call(switchModule, { module: "board", on: false, for: "device" }));
  assert.equal(alone.orbit.me.may(openBoard).yes, false);
  assert.deepEqual(await status(alone), { active: false, seen: 0, total: 3 });
  await alone.device.close();
  await together.device.close();
});

test("progress outlives a crash and the change from working alone to a team, and is kept on this device only", { tags: ["system.interface-tour"] }, async () => {
  const one = await guideDevice(solo), { world, device } = one;
  await world.finish(one.orbit.me.call(noteSeen, { seen: "board" }));
  await world.finish(one.orbit.me.call(noteSeen, { seen: "board" }));
  await world.finish(one.orbit.me.call(noteSeen, { seen: "inbox" }));
  await world.run();
  assert.equal(device.disk.names("log").some(name => device.disk.peek(name)?.includes("guide-progress")), false, "nothing of it goes to the shared log");
  device.cut("killed");
  device.workspace = team;
  const orbit = await device.open();
  assert.deepEqual((await world.finish(orbit.me.call(startTour, {}))).out, { active: false, seen: 2, total: 4 });
  await device.close();
});

test("whoever waits for the tour sees its reload hold begin and release, also when no place can be seen and the card never stands", { tags: ["system.interface-tour"] }, async () => {
  const trace: string[] = [];
  const life = new Life({ win: state(undefined as never), clock: { now: () => 0, after: () => () => {} }, report: error => { throw error; } });
  life.end();
  const host = { life, report: (error: unknown) => { throw error; } }, looked: string[] = [];
  const { world, device, orbit } = await guideDevice(solo, { skip: ["forge"],
    services: opened => [
      offer(screens, { host: { ...host, home: { host } }, stay: (signal: AbortSignal) => opened().stay(opened().me, signal), note: state(null) } as unknown as Screens),
      offer(guideHost, { places: name => { trace.push("places"); looked.push(name); return []; }, lastNote: () => null, hasNote: () => false, previousGuide: async () => undefined }),
    ],
  });
  const off = orbit.work.onActivity(() => { trace.push("activity"); });
  const started = orbit.me.call(startTour, {});
  await world.run(world.now + 1_000);
  assert.deepEqual((await started).out, { active: false, seen: 0, total: 4 });
  off();
  const at = trace.indexOf("places");
  assert.deepEqual([at > 0 && trace[at - 1] === "activity" && trace[at + 1] === "activity", orbit.work.activity("system:restart"), looked], [true, undefined, [openBoard.name.zh]]);
  await device.close();
});
