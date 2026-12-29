import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { reportOf, type Report } from "../../../server/telemetry/report.ts";
import { mapProblem } from "../../../server/telemetry/source.ts";
import { Adder, most } from "../../../server/telemetry/sums.ts";
import { addDays, daysBetween } from "../../../src/shared/day.ts";
import { errorKey, firstOf, floors, framesOf, limits, mondayOf, placeKey, type Build, type Fault, type Message, type Use } from "../../../src/shared/usage.ts";
import { good } from "../../shared/usage/examples.ts";
import { all, at, newId, newStore } from "./kit.ts";

const full = good["a day with use and an error"]!;
const from = "2026-12-01", length = 60, operations = ["comment.create", "search.find", "task.create", "task.update"], modules = ["comment", "search", "task"], reasons = ["failed"];
const releases = [{ version: "0.1.0-dev.24", day: from }, { version: "0.1.0-dev.25", day: addDays(from, 20) }, { version: "0.1.0-dev.26", day: addDays(from, 41) }];
/** One statement a line, so that line and place are the same thing. The third release has all of it three lines further down. */
const lines = Array.from({ length: 12 }, (_, i) => "throw new Error(" + i + ");");
function mapOf(shift: number): string {
  return JSON.stringify({ version: 3, names: [], sources: ["../src/a.ts"], sourcesContent: [[...Array(shift).fill("//"), ...lines].join("\n")], mappings: ";" + ["AA" + "ADGJM"[0] + "A", ...Array(11).fill("AACA")].join(";") });
}

function random(seed: number): () => number {
  return () => {
    seed = seed + 0x6d2b79f5 | 0;
    let mixed = Math.imul(seed ^ seed >>> 15, 1 | seed);
    mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
    return ((mixed ^ mixed >>> 14) >>> 0) / 4_294_967_296;
  };
}
class Truth {
  readonly #sets = new Map<string, Set<number>>();
  add(of: string, device: number): void { this.#sets.set(of, (this.#sets.get(of) ?? new Set()).add(device)); }
  count(of: string): number { return this.#sets.get(of)?.size ?? 0; }
  keys(start: string): string[] { return [...this.#sets.keys()].filter(key => key.startsWith(start)).map(key => key.slice(start.length)).sort(); }
}

test("60 days of 14 devices, with updates, holidays, late and repeated messages, give exactly their number by day, week, month, operation and error", { tags: ["telemetry.send"] }, async t => {
  let today = from, givenUp = 0;
  const chance = random(24), { store } = await newStore(t, { now: () => at(today) }), truth = new Truth(), messages = new Map<string, number>(), pick = (n: number): number => Math.floor(chance() * n);
  for (const { version } of releases) await store.addBuild(JSON.stringify({ version, operations, modules, reasons } satisfies Build), mapOf(0));
  const devices = Array.from({ length: 14 }, (_, id) => ({
    id, version: releases[0]!.version, last: null as string | null, month: "", ops: new Set<string>(), places: new Set<string>(), away: 0,
    waiting: [] as { day: string; version: string; uses: Omit<Use, "fresh">[]; errors: Omit<Fault, "fresh">[] }[],
  }));
  for (let n = 0; n < length + 20; n++) {
    today = addDays(from, n);
    const bodies: string[] = [];
    for (const device of devices) {
      if (n < length && chance() < 0.6) {
        const use = (): { uses: Omit<Use, "fresh">[]; errors: Omit<Fault, "fresh">[] } => ({
          uses: operations.flatMap(op => (["agent", "person"] as const).filter(() => chance() < 0.25).map(who => ({ op, who, ms: [1, 0, 0, chance() < 0.2 ? 2 : 0] as const, bad: chance() < 0.2 ? { failed: 1 as const } : {} }))),
          errors: [...new Set([pick(12), pick(12)])].filter(() => chance() < 0.3).sort((a, b) => a - b).map(line => ({ in: "task", kind: "Error" as const, at: [line + 2 + ":1"], times: 1 as const })),
        });
        device.waiting.push({ day: today, version: device.version, ...use() });
        const newest = releases.filter(release => release.day <= today).at(-1)!.version;
        if (device.version !== newest && chance() < 0.3) {
          device.version = newest;
          device.waiting.push({ day: today, version: newest, ...use() });
        }
      }
      if (n === 5 && device.id === 0) device.away = 20;
      if (device.away === 0 && chance() < 0.05) device.away = 1 + pick(13);
      if (device.away > 0) { device.away--; continue; }
      for (const { day, version, uses, errors } of device.waiting.splice(0)) {
        if (daysBetween(day, today) > limits.keeps) { givenUp++; continue; }
        const first = firstOf(day, device.last), month = day.slice(0, 7);
        if (device.month !== month) { device.month = month; device.ops.clear(); }
        const message: Message = {
          ...full, id: newId(), day, version, first,
          uses: uses.map(use => ({ ...use, fresh: !device.ops.has(use.op) })),
          errors: errors.map(error => ({ ...error, fresh: !device.places.has(version + placeKey(error)) })).sort((a, b) => errorKey(a) < errorKey(b) ? -1 : 1),
        };
        device.last = day;
        for (const { op } of uses) { device.ops.add(op); truth.add("op " + month + " " + op, device.id); }
        for (const error of errors) { device.places.add(version + placeKey(error)); truth.add("error " + version + " " + error.at[0], device.id); }
        for (const key of ["day " + day, "week " + mondayOf(day), "month " + month]) truth.add(key, device.id);
        messages.set(day, (messages.get(day) ?? 0) + 1);
        const body = JSON.stringify(message);
        bodies.push(body);
        if (chance() < 0.1) bodies.push(body);
      }
    }
    for (const answer of await Promise.all(bodies.map(body => store.take(body)))) strictEqual(answer.status, 204, JSON.stringify(answer));
    if (n % 7 === 0 || n === length + 19) await store.refresh();
  }

  ok(givenUp > 0);
  const builds = await store.builds(), reports = new Map<string, Report>();
  for (const month of truth.keys("month ")) reports.set(month, await reportOf(month, store.sums(), builds));
  deepStrictEqual([...reports.keys()], ["2026-12", "2027-01"]);
  for (const [month, report] of reports) {
    strictEqual(report.devices, truth.count("month " + month));
    deepStrictEqual(report.days.map(({ day, devices, messages }) => [day, devices, messages]), truth.keys("day " + month).map(rest => month + rest).map(day => [day, truth.count("day " + day), messages.get(day)]));
    for (const { monday, devices } of report.weeks) strictEqual(devices, truth.count("week " + monday), monday);
    deepStrictEqual(Object.fromEntries(report.operations.map(({ op, devices }) => [op, devices])), Object.fromEntries(report.operations.map(({ op }) => [op, truth.count("op " + month + " " + op)])));
    strictEqual(report.operations.length, truth.keys("op " + month + " ").length);
  }
  const seen = new Set([...reports.values()].flatMap(({ weeks }) => weeks.map(({ monday }) => monday)));
  deepStrictEqual([...seen].sort(), truth.keys("week "));
  const [before, met] = [1, 2].map(i => reports.get("2027-01")!.errors.filter(({ version }) => version === releases[i]!.version));
  ok(before && met);
  ok(before.length > 5 && met.length > 5);
  for (const { version, source, devices } of [...before, ...met]) strictEqual(devices, truth.count("error " + version + " " + (Number(/\d+/.exec(source[0]!.slice(9))![0]) + 2) + ":1"), source[0]);
  strictEqual(met.length, truth.keys("error " + releases[2]!.version).length);
  ok((await all(store.sums())).every(({ closed }) => closed));
});

const adder = (): Adder => new Adder((_, frame) => "line " + frame.split(":")[0]);
const summed = (messages: readonly Message[]): ReturnType<Adder["sums"]>["versions"][string] => {
  const one = adder();
  for (const message of messages) one.add(message);
  return one.sums(full.day, false).versions[full.version]!;
};
const [create, find] = [full.uses[1]!, full.uses[0]!], fault = full.errors[0]!;

test("a device counts once for an operation that person and agent used, and once for a place that two stacks lead to", { tags: ["telemetry.send"] }, () => {
  const sums = summed([{ ...full, uses: [{ ...create, who: "agent" }, create], errors: [{ ...fault, at: ["1:1", "2:1"] }, { ...fault, at: ["1:9", "2:9"], fresh: false }] }]);
  deepStrictEqual(sums.fresh, { "task.create": 1 });
  deepStrictEqual(Object.values(sums.errors), [{ in: fault.in, kind: fault.kind, source: ["line 1", "line 2"], messages: 1, fresh: 1 }]);
});

test("a message weighs as much as one device, whatever numbers it names", { tags: ["telemetry.send"] }, () => {
  const ordinary = { ...full, uses: [{ ...find, ms: [1, 0, 0, 0] as const }] }, forged = { ...full, uses: [{ ...find, ms: [5, 5, 5, 5] as const }], errors: [{ ...fault, times: 5 as const }] };
  const [one, other] = [summed([ordinary]), summed([forged])];
  strictEqual(one.uses["search.find agent"]!.messages, other.uses["search.find agent"]!.messages);
  deepStrictEqual(other.uses["search.find agent"]!.calls, Array(4).fill(floors.count[5]));
  deepStrictEqual(Object.values(one.errors), Object.values(other.errors));
});

test("a flood of invented places and versions of Obsidian stays small, and what is met most stays visible", { tags: ["telemetry.send"] }, () => {
  const flood = Array.from({ length: 1100 }, (_, i): Message => ({ ...full, app: "9." + i % 1000, errors: Array.from({ length: 20 }, (_, k) => ({ ...fault, at: [i * 20 + k + 1 + ":1"] })) }));
  const sums = summed([...Array(3).fill(full), ...flood]);
  deepStrictEqual([Object.keys(sums.errors).length, Object.keys(sums.app).length], [most.errors, most.apps + 1]);
  strictEqual(Object.values(sums.errors)[0]!.messages, 3);
  strictEqual(sums.app["1.16"], 3);
  strictEqual(Object.keys(summed([...flood, ...Array(3).fill({ ...full, errors: [{ ...fault, at: ["99999:1"] }] })]).errors).some(key => key.includes("99999")), false, "Places beyond the limit are kept in memory");
  strictEqual(Object.values(sums.errors).reduce((sum, { messages }) => sum + messages, sums.rest), 3 + 1100 * 20);
});

test("a day with more than three times the ordinary number of messages is marked, a slow growth is not", { tags: ["telemetry.send"] }, async () => {
  const sizes = [10, 11, 12, 10, 9, 14, 10, 20, 31, 28, 12, 95];
  async function* days(): AsyncGenerator<ReturnType<Adder["sums"]>> {
    for (const [i, size] of sizes.entries()) { const one = adder(); for (let n = 0; n < size; n++) one.add(full); yield one.sums(addDays("2027-01-01", i), false); }
  }
  deepStrictEqual((await reportOf("2027-01", days(), new Map())).days.filter(({ odd }) => odd).map(({ day }) => day), ["2027-01-12"]);
});

test("an error in the minified bundle is found as file and line of source, as Obsidian loads it, and stays the same place when code above it moves", { tags: ["telemetry.send"] }, async t => {
  const { store } = await newStore(t, { now: () => at("2027-01-02") }), found: string[][] = [];
  for (const [i, above] of ["", "// a new line\n".repeat(3)].entries()) {
    const version = "0.1.0-dev.3" + i;
    const { outputFiles } = await build({
      stdin: { contents: above + 'export function openNote(title: string): never {\n  throw new TypeError("cannot open " + title);\n}\nexport const run = () => openNote("Salary");', sourcefile: "src/note.ts", loader: "ts" },
      bundle: true, format: "cjs", minify: true, write: false, sourcemap: "external", outfile: "main.js", banner: { js: "\n" }, logLevel: "silent",
    });
    const map = outputFiles.find(file => file.path.endsWith(".map"))!.text, code = outputFiles.find(file => file.path.endsWith(".js"))!.text, module = { exports: {} as { run: () => never } };
    strictEqual(mapProblem(JSON.parse(map)), undefined);
    vm.runInThisContext("(function anonymous(require,module,exports){" + code + "\n})\n//# sourceURL=plugin:orbit\n")(null, module, module.exports);
    let stack = "";
    try { module.exports.run(); } catch (error) { stack = (error as Error).stack!; }
    await store.addBuild(JSON.stringify({ version, operations: ["search.find", "task.create"], modules: ["task"], reasons: ["failed", "too-long"] }), map);
    strictEqual((await store.take(JSON.stringify({ ...full, id: newId(), version, errors: [{ ...fault, at: framesOf(stack) }] }))).status, 204);
    await store.refresh();
    const [sums] = await all(store.sums());
    found.push([...Object.values(sums!.versions[version]!.errors)[0]!.source]);
  }
  deepStrictEqual(found[0], ['src/note.ts throw new TypeError("cannot open " + title);', 'src/note.ts export const run = () => openNote("Salary");']);
  deepStrictEqual(found[1], found[0]);
});
