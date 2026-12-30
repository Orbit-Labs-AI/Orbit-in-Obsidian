import { deepStrictEqual, doesNotMatch, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { sideView } from "../../../src/contracts/detail.ts";
import type { FieldsService } from "../../../src/contracts/editor.ts";
import { createTask, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import type { Key, Screen as ViewScreen } from "../../../src/kernel/index.ts";
import { Desk } from "../../../src/modules/detail/desk.ts";
import { Pair } from "../../../src/modules/detail/pair.ts";
import { Side } from "../../../src/modules/detail/side.ts";
import type { Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { taskModules } from "../task/fixture.ts";

const field = (parent: HTMLElement, { text = "" }: { text?: string }) => {
  const el = parent.ownerDocument.createElement("p");
  el.textContent = text;
  parent.append(el);
  return { el, get text() { return el.textContent!; }, set text(next) { el.textContent = next; }, get empty() { return !el.textContent; }, composing: false, locked: false, kind: "plain", focus() {}, insert() {}, set() {} };
};
const writing = (() => ({
  field, show: field, composer: (parent: HTMLElement, options: object) => ({ field: field(parent, options), state: "empty", settle: async () => true }),
  text: (parent: HTMLElement, { base }: { base: { text: string } }) => Object.assign(field(parent, base), { changed() {}, settle: async () => true }),
})) as unknown as FieldsService;

export async function begin(first: (task: TaskKey) => unknown = item => ({ item }), { visible, dialogs }: { visible?: () => boolean; dialogs?: Key[] } = {}) {
  const world = new World(5), device = new Device(world, [...taskModules], "ada"), orbit = await device.open(), dom = domHost(), end = new AbortController();
  for (const name of ["project", "task", "detail"]) await world.finish(orbit.part(name).start());
  const make = async (title: string) => (await world.finish(orbit.me.call(createTask, { title } as never))).out.tasks[0]!;
  const one = await make("Print the plates"), two = await make("Order the paper");
  const el = dom.host.home.win.peek().document.createElement("div"), titles: string[] = [], kept: unknown[] = [], opened: unknown[] = [], reported: unknown[] = [];
  dom.host.home.win.peek().document.body.append(el);
  const view = { el, signal: end.signal, input: first(one), host: dom.host, title: (words: string) => { titles.push(words); }, close: () => { end.abort(); }, pressed: () => undefined, keep: (look: unknown) => { kept.push(look); } } as unknown as ViewScreen;
  const stay = (until: AbortSignal) => orbit.stay(orbit.me, until);
  const ui = { host: dom.host, here: dom.host.home, stay, pressed: () => undefined, lines: () => [], open: async (what: { id: string }, input: unknown) => { opened.push([what.id, input]); }, ...(visible && { visible }) } as unknown as Screens;
  const pair = new Pair(() => {
    if (!dialogs) throw new Error("no dialog here");
    return { desk: { holds: (item: Key) => dialogs.includes(item), open: async ({ item }: { item: Key }) => { dialogs.push(item); return "dialog" as const; } } as unknown as Desk, get open() { return dialogs.length > 0; }, roomy: true, front() {} };
  }), side = new Side(ui, writing, pair, view);
  const before = orbit.count(), viewStay = stay(end.signal);
  side.desk = new Desk({
    stay: stay(new AbortController().signal), during: stay, pressed: () => undefined, tell() {}, report: error => { reported.push(error); }, say() {}, wait: (ms, run) => world.later(ms, run), random: () => String(world.below(1e9)),
  }, side, viewStay);
  side.begin(viewStay);
  const settle = async () => { for (let n = 0; n < 4; n++) { await world.run(); dom.flushFrames?.(); await new Promise(done => setImmediate(done)); } };
  await settle();
  return { world, orbit, before, pair, side, el, titles, kept, opened, reported, end, one, two, settle, open: async (item: Key) => { const shown = await world.finish(pair.open({ item })); await settle(); return shown; } };
}

test("held at the side, the item stands in the view, the next one opens there with a way back, and Obsidian keeps which", { tags: ["detail.side"] }, async () => {
  const { world, orbit, el, side, titles, kept, reported, one, two, open, settle } = await begin();
  deepStrictEqual(reported, []);
  strictEqual(side.desk.top?.key, one);
  match(el.textContent!, /Print the plates/);
  deepStrictEqual([titles.at(-1), kept.at(-1)], ["Print the plates", { item: one }]);
  match(el.textContent!, /Tue 5 Jan/);
  await world.finish(orbit.me.call(updateTask, { tasks: [one], set: { due: null } } as never));
  await settle();
  doesNotMatch(el.textContent!, /5 Jan/);
  strictEqual(await open(two), "side");
  match(el.textContent!, /Order the paper/);
  deepStrictEqual([titles.at(-1), kept.at(-1)], ["Order the paper", { item: two }]);
  side.back();
  await settle();
  deepStrictEqual([side.desk.top?.key, titles.at(-1)], [one, "Print the plates"]);
});

test("while the view at the side is not shown an item opens in a dialog", { tags: ["detail.side"] }, async () => {
  const dialogs: Key[] = [], { side, open, one, reported } = await begin(() => ({}), { visible: () => false, dialogs });
  deepStrictEqual([await open(one), dialogs, side.desk.top], ["dialog", [one], null]);
  strictEqual(side.open, false);
  deepStrictEqual(reported, []);
});

test("the item that the view at the side holds comes forward instead of opening twice", { tags: ["detail.side"] }, async () => {
  const dialogs: Key[] = [], { open, one, opened } = await begin(item => ({ item }), { visible: () => false, dialogs });
  deepStrictEqual([await open(one), dialogs, opened], ["side", [], [["detail.side", { item: one }]]]);
});

test("an empty view says what it is for, and once it is closed items open elsewhere", { tags: ["detail.side"] }, async () => {
  const { el, pair, side, end, settle, reported, orbit, before } = await begin(() => ({}));
  match(el.textContent!, /it shows here/);
  strictEqual(pair.side, side);
  end.abort();
  await settle();
  deepStrictEqual([pair.side, reported], [null, []]);
  const after = orbit.count();
  deepStrictEqual([after["watching"], after["lives"]], [before["watching"], before["lives"]]);
  strictEqual((sideView.data as { place: string }).place, "side");
});
