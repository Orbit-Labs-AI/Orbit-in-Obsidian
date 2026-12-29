import assert from "node:assert/strict";
import { test } from "node:test";
import { command, contract, implement, offer, operation, Orbit, shape, switchModule, view, ways, type Json, type Module, type Setup, type When } from "../../../src/kernel/index.ts";
import { belongs } from "../../../src/ui/belongs.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { standing, type Widths } from "../../../src/ui/parts/places/room.ts";
import { absence, unnamed } from "../../../src/ui/shell/absence.ts";
import { Looks } from "../../../src/ui/shell/looks.ts";
import { restored, type Declared } from "../../../src/ui/shell/stage.ts";
import { goes, placesOf, type Offers } from "../../../src/ui/shell/ways.ts";
import { Device, World } from "../../kit/world/world.ts";

const wide: Widths = { pages: [60, 70, 80, 110, 70], beside: { words: 200, icons: 100 }, more: 32, here: 0, always: true, room: 622 };

test("the words of what stands beside go first, then the last pages, and at last all is in one menu", { tags: ["ui.places"] }, () => {
  const at = (room: number, here = 0) => standing({ ...wide, room, here });
  assert.deepEqual(at(622), { pages: [0, 1, 2, 3, 4], beside: "words", more: true });
  assert.deepEqual(at(621), { pages: [0, 1, 2, 3, 4], beside: "icons", more: true });
  assert.deepEqual(at(521), { pages: [0, 1, 2, 3], beside: "icons", more: true });
  assert.deepEqual(at(360, 3), { pages: [0, 3], beside: "icons", more: true });
  assert.deepEqual(at(192), { pages: [0], beside: "icons", more: true });
  assert.equal(at(191), "menu");
  assert.deepEqual(at(200, -1), { pages: [0], beside: "icons", more: true });
});

test("the row never needs more than there is, for any widths, room and present page", () => {
  let seed = 7;
  const next = (most: number) => (seed = seed * 48271 % 2147483647) % most;
  for (let turn = 0; turn < 20_000; turn += 1) {
    const pages = Array.from({ length: next(8) }, () => 30 + next(200)), icons = next(3) * 44, widths = { pages, beside: { words: icons + next(200), icons }, more: 44, here: pages.length ? next(pages.length + 1) - 1 : -1, always: next(2) === 1, room: next(1200) }, now = standing(widths);
    if (now === "menu") { assert.ok((pages[widths.here] ?? 0) + icons + 44 > widths.room); continue; }
    const needs = now.pages.reduce((sum, at) => sum + pages[at]!, widths.beside[now.beside] + (now.more ? 44 : 0));
    assert.ok(needs <= widths.room && (widths.here < 0 || now.pages.includes(widths.here)) && (now.more || now.pages.length === pages.length), JSON.stringify({ widths, now }));
  }
});

function memory() {
  const all = new Map<string, unknown>();
  return { all, read: (key: string) => structuredClone(all.get(key) ?? null), write: (key: string, value: unknown) => { if (value === null) all.delete(key); else all.set(key, structuredClone(value)); return true; } };
}
test("two tabs never take each other's look, also when one is a copy of the other", { tags: ["ui.places", "ui.move-window"] }, () => {
  const looks = new Looks(memory()), named: string[] = [], left = looks.open(undefined, () => named.push("left")), right = looks.open(undefined, () => named.push("right"));
  assert.deepEqual([left.key, left.value, named], [undefined, undefined, []]);
  left.keep({ search: "Tes" });
  right.keep({ search: "yes" });
  left.keep({ search: "Test" });
  assert.deepEqual(named, ["left", "right"]);
  const copy = looks.open(left.key, () => named.push("copy"));
  assert.deepEqual([copy.value, copy.key !== left.key, named.at(-1)], [{ search: "Test" }, true, "copy"]);
  copy.keep({ search: "copy" });
  for (const one of [left, right, copy]) one.end();
  assert.deepEqual([left, right, copy].map(one => looks.open(one.key, () => {}).value), [{ search: "Test" }, { search: "yes" }, { search: "copy" }]);
});
test("a look that this device does not know begins empty under its key, and the oldest ones go, but none that is open", { tags: ["store.device-caches", "store.view-snapshots"] }, () => {
  const kept = memory(), looks = new Looks(kept), far = looks.open("from-elsewhere", () => assert.fail("it has a key"));
  assert.equal(far.value, undefined);
  far.keep({ n: -1 } satisfies Json);
  for (let n = 0; n < 230; n += 1) { const one = looks.open(undefined, () => {}); one.keep({ n }); one.end(); }
  assert.equal([...kept.all.keys()].filter(key => key.startsWith("look:")).length, 200);
  assert.deepEqual([kept.read("look:from-elsewhere"), (kept.read("looks") as string[]).length], [{ n: -1 }, 200]);
});
test("the layout holds the key of a look and the input, and neither takes the other for its own", { tags: ["ui.places", "ui.move-window", "store.view-snapshots"] }, () => {
  assert.deepEqual(restored(shape({}), { look: "k1", input: {} }), { kept: { input: {} }, input: {}, lost: false, look: "k1" });
  assert.deepEqual(restored(undefined, { look: 7 }), { kept: {}, input: undefined, lost: false, look: undefined });
});

const said = (id: string) => ({ zh: id, en: id });
const place = (id: string, rank: number | undefined, when?: When, side = false): { readonly module: Module; readonly view: Declared; readonly open: string } => {
  const main = view({ id: `${id}.page`, feature: `${id}.page` as const, name: said(id), icon: "x", place: side ? "side" : "main", ...rank !== undefined && { rank } });
  const open = operation({ id: `${id}.open` as const, feature: `${id}.page` as const, name: said(id), what: said(id), does: "read", agent: "may", input: shape({}) });
  const of = contract({ id, name: said(id), ...when && { when }, operations: { open }, gives: [main, command(open)] });
  return { module: { of, load: async () => ({ default: implement(of, () => ({ operations: { open: () => {} }, gives: { [main.id]: () => {} } }) as never) }) }, view: { module: id, what: main }, open: open.id };
};
async function open(setup: Setup) {
  const all = [place("decisions", 30), place("inbox", 10, undefined, true), place("board", 10), place("bot", 20, undefined, true), place("detail", undefined), place("messages", 40, { alone: { id: "bot" } }), place("votes", 50, { workspace: "team" })];
  const modules = all.map(one => one.module), world = new World(5), mac = new Device(world, modules);
  const orbit = await world.finish(Orbit.open(mac.host(), modules, { ...mac.setup(), services: [offer(screens, {} as Screens)], ...setup }));
  let given: Parameters<typeof goes>[1][] = [];
  orbit.me.items(ways, items => { given = [...items]; });
  await world.finish(orbit.still());
  const offers: Offers = { orbit, dialogs: [], open: async () => {} };
  return {
    line: () => placesOf(all.map(one => one.view), orbit).map(one => one.module),
    offered: () => all.filter(one => { const way = given.find(({ id }) => id === one.open); return way && typeof goes(offers, way) === "function"; }).map(one => one.module.of.id).sort(),
    hidden: () => all.filter(one => unnamed(absence(orbit, one.module.of.id, one.view.what.when))).map(one => one.module.of.id),
    turn: async (module: string, on: boolean) => { await world.finish(Promise.resolve(orbit.me.call(switchModule, { module, on, for: "device" }, { press: orbit.press() }))); await world.finish(orbit.still()); },
  };
}
test("line, command and restored tab give one answer: alone, the message board is there only with an agent to write to", { tags: ["ui.places", "ui.solo-copy-guard"] }, async () => {
  const { line, offered, hidden, turn } = await open({ workspace: { kind: "solo", name: "" } });
  assert.deepEqual(line(), ["board", "decisions", "messages", "inbox", "bot"]);
  assert.deepEqual([offered(), hidden()], [["board", "bot", "decisions", "detail", "inbox", "messages"], ["votes"]]);
  await turn("bot", false);
  assert.deepEqual([line(), offered(), hidden()], [["board", "decisions", "inbox"], ["board", "decisions", "detail", "inbox"], ["messages", "votes"]]);
});
test("in a team the message board needs no agent", async () => {
  const { line, hidden, turn } = await open({ workspace: { kind: "team", name: "Crew" } });
  await turn("bot", false);
  assert.deepEqual([line(), hidden()], [["board", "decisions", "messages", "votes", "inbox"], []]);
});
test("until the workspace is known, what needs somebody else has no name", () => {
  assert.equal(belongs(undefined, () => undefined, "messages", { alone: { id: "bot" } }), undefined);
});
