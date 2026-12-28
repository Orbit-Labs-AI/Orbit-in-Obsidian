import assert from "node:assert/strict";
import { test } from "node:test";
import { command, contract, dialog, implement, maybe, offer, operation, Orbit, Refusal, shape, text, way, ways as point, type Module } from "../../../src/kernel/index.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { arrange } from "../../../src/ui/parts/menu/lines.ts";
import { presses } from "../../../src/ui/shell/press.ts";
import { isUnsaid } from "../../../src/ui/shell/refusal.ts";
import { taken } from "../../../src/ui/shell/stage.ts";
import { goes, hotkeysOf, linesOf, oldCommand, runs, type AnyWay, type Offers } from "../../../src/ui/shell/ways.ts";
import { Device, World } from "../../kit/world/world.ts";

const words = (en: string) => ({ en, zh: en }), read = { feature: "t.one", what: words("What"), does: "read", agent: "may" } as const;
const plain = operation({ ...read, id: "t.plain", name: words("Plain"), input: shape({ id: maybe(text(9)) }) });
const needy = operation({ ...read, id: "t.needy", name: words("Needy"), input: shape({ title: text(9) }) });
const lost = operation({ ...read, id: "t.lost", name: words("Lost"), input: shape({ title: text(9) }) });
const refuse = operation({ ...read, id: "t.refuse", name: words("Refuse"), input: shape({}) });
const touch = operation({ ...read, id: "t.touch", name: words("Touch"), input: shape({ path: text(90) }) });
const ask = dialog({ id: "t.ask", feature: "t.one", name: words("Ask"), icon: "plus", size: "small", input: shape({ title: maybe(text(9)) }), main: needy });
const of = contract({ id: "t", name: words("T"), operations: { plain, needy, lost, refuse, touch }, gives: [ask, command(plain), command(needy), command(lost),
  way("menu", plain, { id: "t.a", at: "task", order: 2 }), way("menu", plain, { id: "t.b", at: "task", order: 1, input: { id: "fixed" } }), way("menu", lost, { id: "t.c", at: "task" }), way("menu", plain, { id: "t.d", at: "note" })] });
const did: unknown[] = [];
const module: Module = { of, load: async () => ({ default: implement(of, () => ({
  operations: { plain: input => { did.push(input); }, needy: input => { did.push(input); }, lost: () => {}, touch: input => { did.push(input); }, refuse: () => { throw new Refusal("not-allowed", { zh: "不行", en: "No" }); } },
  gives: { "t.ask": () => {} },
})) }) };

async function open() {
  const world = new World(5), mac = new Device(world, [module]), refused: unknown[] = [], opened: unknown[] = [];
  const orbit = await world.finish(Orbit.open(mac.host(), [module], { ...mac.setup(), services: [offer(screens, {} as Screens)], refused: error => { refused.push(error); } }));
  let all: readonly AnyWay[] = [];
  orbit.me.items(point, items => { all = items; });
  await world.finish(orbit.still());
  const offers: Offers = { orbit, dialogs: [{ module: "t", what: ask }], open: async ({ what }, input) => { opened.push([what.id, input]); } };
  return { world, orbit, offers, refused, opened, all, named: (id: string) => all.find(one => one.id === id)! };
}

test("a way runs its operation, opens the dialog that asks for what is missing, or is not offered", async () => {
  const { world, offers, opened, named } = await open();
  await world.finish(goes(offers, named("t.plain"))!(undefined));
  assert.deepEqual(did.splice(0), [{}]);
  await goes(offers, named("t.needy"))!(undefined);
  assert.deepEqual(opened, [["t.ask", {}]]);
  await world.finish(goes(offers, named("t.needy"), { title: "Now" })!(undefined));
  assert.deepEqual(did.splice(0), [{ title: "Now" }]);
  assert.equal(goes(offers, named("t.lost")), null);
});

test("lines of a menu keep their own names, stand in their order and know what the menu belongs to", async () => {
  const { world, offers, all } = await open(), lines = linesOf(offers, all, "task", { id: "T-1" }, () => undefined);
  assert.deepEqual(arrange([...lines, ...lines]).flat().map(({ id }) => id), ["t.b", "t.a"]);
  for (const line of lines) await world.finish(Promise.resolve(line.onPress({ event: new Event("click") } as never)));
  assert.deepEqual(did.splice(0), [{ id: "T-1" }, { id: "T-1" }]);
});

test("an act of the person that is refused and not awaited is told once, an awaited or automatic one is not", async () => {
  const { world, orbit, refused } = await open();
  void orbit.me.call(refuse, {});
  await world.finish(orbit.still());
  assert.deepEqual(refused.map(error => (error as Refusal).says.en), ["No"]);
  await assert.rejects(world.finish(Promise.resolve(orbit.me.call(refuse, {}))));
  void orbit.as({ person: "me" }, "automatic").call(refuse, {});
  await world.finish(orbit.still());
  assert.equal(refused.length, 1);
});

test("a gesture comes only from the browser's own event, and one event gives one", () => {
  let made = 0;
  const pressed = presses(() => { made += 1; return {} as never; });
  for (const false_ of [undefined, null, {}, { isTrusted: true }, new Event("click"), Object.create(new Event("click"), { isTrusted: { value: true } })]) assert.equal(pressed(false_), undefined);
  assert.equal(made, 0);
});

test("input from a layout is taken only if the view still takes it", () => {
  const type = shape({ id: maybe(text(3)) });
  assert.deepEqual([taken(type, { id: "a" }), taken(type, undefined), taken(type, { other: 1 }).ok, taken(shape({ id: text(3) }), undefined).ok, taken(undefined, { id: "a" })],
    [{ ok: true, value: { id: "a" } }, { ok: true, value: {} }, false, false, { ok: true, value: undefined }]);
});

test("words for developers are never shown, and an old command is found by its key", () => {
  assert.deepEqual([new Error("x"), new Refusal("failed", "raw"), new Refusal("name-taken", { zh: "重名", en: "Taken" })].map(isUnsaid), [true, true, false]);
  assert.deepEqual(["team/orbit-board/command/new-task", "x"].map(oldCommand), ["orbit-board:new-task", undefined]);
});

test("a command that needs a note is offered only with one, and its operation gets it where it takes one", async () => {
  const { world, offers, named } = await open(), way = named("t.plain"), about = (invokes: typeof plain | typeof touch) => ({ ...way, data: { ...way.data, invokes, needs: "note" as const } }) as AnyWay;
  assert.equal(runs({ ...offers, note: null }, about(touch)), null);
  await world.finish(runs({ ...offers, note: "A.md" }, about(touch))!(undefined));
  await world.finish(runs({ ...offers, note: "A.md" }, about(plain))!(undefined));
  assert.deepEqual(did.splice(0), [{ path: "A.md" }, {}]);
});

test("a command begins with the hotkey of the person, else with its own, and with none while an old command still has it", async () => {
  const { named } = await open(), way = named("t.plain"), at = { ...way, data: { ...way.data, hotkey: "Mod+Shift+M", replaces: ["team/orbit-old/command/say"] } } as AnyWay, nine = { modifiers: ["Mod" as const], key: "9" };
  assert.deepEqual(hotkeysOf(at, {}), [{ modifiers: ["Mod", "Shift"], key: "M" }]);
  assert.deepEqual(hotkeysOf(at, {}, { "orbit-old:say": [nine] }), [nine]);
  assert.deepEqual(hotkeysOf(at, {}, { "orbit-old:say": [] }), []);
  assert.deepEqual(hotkeysOf(at, { "orbit-old:say": {} }), []);
});
