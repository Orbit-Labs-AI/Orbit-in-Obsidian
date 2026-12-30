import { deepStrictEqual, doesNotMatch, equal, match, rejects } from "node:assert/strict";
import { test } from "node:test";
import { clipboard } from "../../../../src/contracts/services.ts";
import { copyReport, diagnostic, flush, logLimit, recent, recordHealth, stats, systemModule, type Diagnostic } from "../../../../src/contracts/system.ts";
import { contract, implement, offer, settingsParts, statusItems, type Context, type Item, type Lines, type Line, type Setup } from "../../../../src/kernel/index.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { pressesOf } from "../../../kit/lines.ts";

async function start(form: "computer" | "phone" = "computer") {
  let from!: Context, publish: ((count: number, newer?: boolean) => void) | undefined, copied = "";
  let hold: Promise<void> | undefined;
  const world = new World();
  const of = contract({ id: "source", name: systemModule.name });
  class Here extends Device {
    override get clock() {
      const clock = super.clock;
      return { ...clock, idle: () => hold ?? clock.idle() };
    }
    override setup(): Setup {
      return { ...super.setup(), language: "en", environment: { device: form }, services: [
        offer(recordHealth, { version: "0.1.0-dev.24", watch(show) { publish = show; show(0); return () => { publish = undefined; }; } }),
        offer(clipboard, { async write({ text }) { copied = text; } }),
      ] };
    }
  }
  const device = new Here(world, [
    { of: systemModule, load: () => import("../../../../src/modules/system/index.ts") },
    { of, load: async () => ({ default: implement(of, ctx => { from = ctx; return {}; }) }) },
  ]);
  const orbit = await device.open();
  await world.finish(orbit.part(of.id).start());
  await world.finish(orbit.part("system").start());
  return { device, world, orbit, holdIdle: (until: Promise<void>) => { hold = until; }, report: (entry: Diagnostic) => from.emit(diagnostic, entry), count: () => publish, copied: () => copied };
}

test("only approved diagnostic facts reach this device, queries and the report", {
  tags: ["system.diagnostics-log", "system.diagnostics-query", "system.card-diagnostics", "system.diagram-diagnostics", "system.project-diagnostics"],
}, async () => {
  const { device, world, orbit, report, copied } = await start();
  const marks = { text: "note-MARK", title: "title-MARK", path: "/personal-MARK", address: "address-MARK@invalid.test", name: "name-MARK", token: "token-MARK", body: "remote-MARK" };
  report({ step: "card.fetch", level: "refused", ms: 4, ...marks });
  report({ step: "diagram.render", level: "slow", ms: 110.8, ...marks });
  report({ step: "project.binding", level: "error", ...marks });
  report({ step: "error-MARK", level: "error" } as unknown as Diagnostic);
  report({ step: "card.fetch", level: "error", ms: "token-MARK" } as unknown as Diagnostic);
  await world.run();
  const rows = (await world.finish(orbit.me.call(recent, {}))).out;
  deepStrictEqual(rows.map(row => row.step), ["project.binding", "diagram.render", "card.fetch"]);
  deepStrictEqual((await world.finish(orbit.me.call(recent, { level: "slow", limit: 1 }))).out, [rows[1]]);
  deepStrictEqual((await world.finish(orbit.me.call(recent, { module: "project" }))).out, [rows[0]]);
  deepStrictEqual((await world.finish(orbit.me.call(recent, { since: new Date(world.now + 1).toISOString() }))).out, []);
  deepStrictEqual((await world.finish(orbit.me.call(stats, {}))).out, { retained: 3, pending: 0, dropped: 0 });
  await rejects(world.finish(orbit.me.call(copyReport, {})), { reason: "person-only" });
  await world.finish(orbit.me.call(copyReport, {}, { press: orbit.press() }));
  match(copied(), /card.fetch/);
  match(copied(), /111/);
  match(copied(), /0\.1\.0-dev\.24/);
  equal(copied().includes(new Date(rows[0]!.at).toISOString()), true);
  const file = device.local.names("kernel/device.system.device-log/").map(path => device.local.peek(path) ?? "").join("");
  match(file, /project.binding/);
  doesNotMatch(file + JSON.stringify(rows) + copied(), /MARK/);
  doesNotMatch(device.disk.names().map(path => device.disk.peek(path)).join(), /card.fetch|project.binding|MARK/);
  await device.close();
  const reopened = await device.open();
  deepStrictEqual((await world.finish(reopened.me.call(recent, {}))).out, rows);
  await device.close();
});

test("one list retains the newest entries through a burst and device month rollover", { tags: ["system.diagnostics-log"] }, async () => {
  const { device, world, orbit, report } = await start();
  for (let ms = 0; ms < logLimit + 4; ms++) report({ step: "card.fetch", level: "info", ms });
  await world.run();
  const rows = (await world.finish(orbit.me.call(recent, {}))).out;
  equal(rows.length, logLimit);
  equal(rows[0]!.ms, logLimit + 3);
  equal(rows.at(-1)!.ms, 4);
  equal((await world.finish(orbit.me.call(stats, {}))).out.dropped, 4);
  for (let month = 0; month < 3; month++) {
    world.now = Date.UTC(2027, month, 10);
    report({ step: "diagram.folder", level: "warning", count: month });
    await world.run();
  }
  await device.close();
  const reopened = await device.open();
  const kept = (await world.finish(reopened.me.call(recent, {}))).out;
  equal(kept.length, logLimit);
  deepStrictEqual(kept.slice(0, 3).map(row => row.count), [2, 1, 0]);
  equal(kept.at(-1)!.ms, 7);
  equal(device.local.names("kernel/device.system.device-log/").length, 1);
  await device.close();
});

test("a failed save remains pending and flush retries", { tags: ["system.diagnostics-query"] }, async () => {
  const { device, world, orbit, report } = await start();
  device.local.fails = 1;
  report({ step: "project.request", level: "error" });
  await world.run();
  equal((await world.finish(orbit.me.call(stats, {}))).out.pending, 1);
  await world.finish(orbit.me.call(flush, {}));
  equal((await world.finish(orbit.me.call(stats, {}))).out.pending, 0);
  await device.close();
});

test("quitting saves the last event before the idle lane can run", { tags: ["system.diagnostics-query"] }, async () => {
  const { device, world, orbit, report, holdIdle } = await start();
  const idle = Promise.withResolvers<void>();
  holdIdle(idle.promise);
  report({ step: "diagram.heatmap", level: "warning" });
  try {
    await world.finish(orbit.leaving());
    match(device.local.names("kernel/device.system.device-log/").map(path => device.local.peek(path) ?? "").join(""), /diagram.heatmap/);
  } finally {
    idle.resolve();
    await device.close();
  }
  const reopened = await device.open();
  deepStrictEqual((await world.finish(reopened.me.call(recent, {}))).out.map(row => row.step), ["diagram.heatmap"]);
  await device.close();
});

test("a marked row restored from disk never reaches the list or report", { tags: ["system.diagnostics-log", "system.diagnostics-query"] }, async () => {
  const { device, world, report, copied } = await start();
  report({ step: "project.request", level: "error" });
  report({ step: "card.fetch", level: "warning" });
  await world.run();
  await device.close();
  const path = device.local.names("kernel/device.system.device-log/")[0]!;
  const marked = device.local.peek(path)!.replace('"step":"card.fetch"', '"step":"card.fetch","title":"stored-MARK"');
  match(marked, /stored-MARK/);
  device.local.put(path, marked);
  const reopened = await device.open();
  const rows = (await world.finish(reopened.me.call(recent, {}))).out;
  deepStrictEqual(rows.map(row => row.step), ["project.request"]);
  await world.finish(reopened.me.call(copyReport, {}, { press: reopened.press() }));
  match(copied(), /project.request/);
  doesNotMatch(copied(), /stored-MARK|card.fetch/);
  await device.close();
});

test("a phone has no status item but the review button follows the same record warning in settings", { tags: ["system.health-indicator"] }, async () => {
  const { device, world, orbit, count } = await start("phone");
  const life = new AbortController(), stay = orbit.stay(orbit.me, life.signal);
  let signs = -1, shown = -1;
  stay.items(statusItems, items => { signs = items.length; });
  stay.items(settingsParts, items => {
    const stop = items.find(item => item.id === "system.state")!.code!(stay, lines => { shown = lines.length; });
    if (stop) stay.leaving(stop);
  });
  count()!(1);
  await world.run();
  equal(signs, 0);
  equal(shown, 1);
  count()!(0);
  await world.run();
  equal(shown, 0);
  life.abort();
  await device.close();
});

test("one sign and the same settings entry disappear on repair, not on an unrelated warning", { tags: ["system.health-indicator"] }, async () => {
  const { device, world, orbit, count, report } = await start();
  let words = "", lines: readonly Line[] = [];
  const life = new AbortController(), stay = orbit.stay(orbit.me, life.signal);
  let part!: Item<unknown, Lines>;
  stay.items(settingsParts, items => { part = items.find(item => item.id === "system.state")!; });
  await world.run();
  const stop = (await world.finish(part.load()))(stay, value => { lines = value; });
  stay.items(statusItems, items => items[0]!.code!(stay, value => { words = value.words; }));
  await world.run();
  equal(words, "");
  equal(lines.length, 0);
  count()!(2);
  report({ step: "project.binding", level: "warning" });
  await world.run();
  match(words, /Orbit/);
  equal(lines.length, 1);
  equal(lines[0]?.kind === "state" && lines[0].tone, "warn");
  const [review] = lines.flatMap(pressesOf);
  equal(review && "opens" in review && review.opens.id, "system.problems");
  doesNotMatch(JSON.stringify(lines), /team|member|团队|成员/i);
  count()!(2, true);
  await world.run();
  match(JSON.stringify(lines), /Update Orbit on this device/);
  match(words, /Update/);
  count()!(0);
  await world.run();
  equal(words, "");
  equal(lines.length, 0);
  deepStrictEqual((await world.finish(orbit.me.call(recent, { step: "store.aside" }))).out.map(row => row.level), ["resolved", "warning"]);
  stop?.();
  life.abort();
  await device.close();
  equal(typeof count(), "undefined");
});
