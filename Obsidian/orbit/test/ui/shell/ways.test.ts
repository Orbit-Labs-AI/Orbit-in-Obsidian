import assert from "node:assert/strict";
import { test } from "node:test";
import { command, contract, dialog, flag, implement, list, maybe, offer, operation, Orbit, Refusal, shape, text, way, ways as point, whole, type Module } from "../../../src/kernel/index.ts";
import { state } from "../../../src/ui/component.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { arrange } from "../../../src/ui/parts/menu/lines.ts";
import { presses } from "../../../src/ui/shell/press.ts";
import { isQuiet, isUnsaid } from "../../../src/ui/shell/refusal.ts";
import { taken } from "../../../src/ui/shell/stage.ts";
import { modules } from "../../../src/modules/index.ts";
import { ask, frontOf, goes, hotkeysOf, intoMenu, linesOf, oldCommand, Ways, type AnyWay, type Offers } from "../../../src/ui/shell/ways.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../dom-host.ts";

const words = (en: string) => ({ en, zh: en }), read = { feature: "t.one", what: words("What"), does: "read", agent: "may" } as const;
const plain = operation({ ...read, id: "t.plain", name: words("Plain"), input: shape({ id: maybe(text(9)) }) });
const needy = operation({ ...read, id: "t.needy", name: words("Needy"), input: shape({ title: text(9) }) });
const lost = operation({ ...read, id: "t.lost", name: words("Lost"), input: shape({ title: text(9) }) });
const refuse = operation({ ...read, id: "t.refuse", name: words("Refuse"), input: shape({}) });
const touch = operation({ ...read, id: "t.touch", name: words("Touch"), input: shape({ path: text(90) }) });
const batch = operation({ ...read, id: "t.batch", name: words("Batch"), input: shape({ paths: list(text(90), 100) }) });
const inFolder = operation({ ...read, id: "t.in-folder", name: words("In folder"), input: shape({ folder: text(90) }) });
const many = operation({ ...read, id: "t.many", name: words("Many"), input: shape({ paths: list(text(90), 50) }) });
const touchLink = operation({ ...read, id: "t.link", name: words("Link"), input: shape({ path: text(90), line: whole(1, 1000) }) });
const team = operation({ ...read, id: "t.team", name: words("Team"), input: shape({}), when: { workspace: "team" } });
const secret = operation({ ...read, id: "t.secret", name: words("Secret"), input: shape({ secret: flag() }) });
const askView = dialog({ id: "t.ask", feature: "t.one", name: words("Ask"), icon: "plus", size: "small", input: shape({ title: maybe(text(9)) }), main: needy });
const of = contract({ id: "t", name: words("T"), operations: { plain, needy, lost, refuse, team, secret, touch, touchLink, batch, inFolder, many }, gives: [askView, command(plain), command(needy), command(lost), command(team),
  ...[plain, needy, lost, team].map(one => way("ribbon", one, { id: one.id + "-sign" })), way("menu", secret, { id: "t.yes", at: "secret", input: { secret: true } }), way("menu", secret, { id: "t.no", at: "secret", input: { secret: false } }),
  way("menu", plain, { id: "t.a", at: "task", order: 2 }), way("menu", plain, { id: "t.b", at: "task", order: 1, input: { id: "fixed" } }), way("menu", lost, { id: "t.c", at: "task" }), way("menu", plain, { id: "t.d", at: "note" }),
  way("menu", touch, { id: "t.one-path", at: ["file", "folder", "files-multi"], order: 1 }), way("menu", batch, { id: "t.many-paths", at: ["file", "folder", "files-multi"], order: 2 }), way("menu", inFolder, { id: "t.folder-only", at: "folder", order: 3 })] });
const did: unknown[] = [];
const module: Module = { of, load: async () => ({ default: implement(of, () => ({
  operations: { plain: input => { did.push(input); }, needy: input => { did.push(input); }, lost: () => {}, touch: input => { did.push(input); }, touchLink: input => { did.push(input); }, batch: input => { did.push(input); }, inFolder: input => { did.push(input); }, many: input => { did.push(input); }, team: () => {}, secret: () => {}, refuse: () => { throw new Refusal("not-allowed", { zh: "不行", en: "No" }); } },
  gives: { "t.ask": () => {} },
})) }) };

let denied: string[] = [];
const guard = contract({ id: "guard", guards: true });
const guardModule: Module = { of: guard, load: async () => ({ default: implement(guard, () => ({ guard: {
  may: ({ operation, input }) => denied.includes(operation.id) || (operation === touch && denied.includes((input as { path?: string })?.path ?? "no-note")) || (input as { secret?: boolean } | undefined)?.secret ? { yes: false, code: "not-allowed", says: words("The guard says no") } : { yes: true }, sees: () => true,
} })) }) };
const run = (found: ReturnType<typeof ask>) => { assert.ok(!(found instanceof Refusal)); return found(undefined); };

async function open(part = module) {
  denied = [];
  const world = new World(5), mac = new Device(world, [part, guardModule]), refused: unknown[] = [], opened: unknown[] = [];
  const orbit = await world.finish(Orbit.open(mac.host(), [part, guardModule], { ...mac.setup(), services: [offer(screens, {} as Screens)], refused: error => { refused.push(error); } }));
  let all: readonly AnyWay[] = [];
  orbit.me.items(point, items => { all = items; });
  await world.finish(orbit.still());
  const offers: Offers = { orbit, dialogs: [{ module: "t", what: askView }], open: async ({ what }, input) => { opened.push([what.id, input]); } };
  return { world, orbit, offers, refused, opened, all, named: (id: string) => all.find(one => one.id === id)! };
}

test("a way runs its operation, opens the dialog that asks for what is missing, or is not offered", async () => {
  const { world, offers, opened, named } = await open();
  await world.finish(run(ask(offers, named("t.plain"))));
  assert.deepEqual(did.splice(0), [{}]);
  await run(ask(offers, named("t.needy")));
  assert.deepEqual(opened, [["t.ask", {}]]);
  await world.finish(run(ask(offers, named("t.needy"), { title: "Now" })));
  assert.deepEqual(did.splice(0), [{ title: "Now" }]);
  for (const [way, about, reason] of [["t.lost", undefined, "invalid"], ["t.needy", { title: 9 }, "invalid"], ["t.team", undefined, "off"]] as const) {
    const found = ask(offers, named(way), about);
    assert.equal(found instanceof Refusal && found.reason, reason, way);
  }
});

test("one press shows progress until a late module starts and runs its command once", async t => {
  const ui = domHost(), ready = Promise.withResolvers<void>();
  t.after(ui.dispose);
  const { world, orbit, offers, named } = await open({ of, async load() { await ready.promise; return module.load(); } });
  const go = goes(offers, named("t.plain"));
  assert.ok(!(go instanceof Refusal));
  const done = go(undefined, ui.ground);
  const busy = () => !!ui.win.document.querySelector(".orbit-loading-state-inline");
  assert.ok(!busy());
  ui.clock.pass(500);
  await world.run(world.now + 500);
  assert.equal(orbit.part(of.id).state, "starting");
  const loading = busy();
  ready.resolve();
  await world.finish(done);
  assert.deepEqual(did.splice(0), [{}]);
  assert.ok(loading, "the command showed no progress while its module was starting");
  assert.ok(!busy());
  await world.finish(orbit.close());
});

test("rights are asked with exactly the input of the way, also for a menu", async () => {
  const { offers, all, named } = await open();
  assert.deepEqual(linesOf(offers, all, "secret", undefined, async () => {}).map(({ id }) => id), ["t.no"]);
  const found = ask(offers, named("t.yes"));
  assert.equal(found instanceof Refusal && found.says.en, "The guard says no");
  assert.ok(ask(offers, named("t.needy"), { secret: true }) instanceof Refusal);
});

test("ribbon and commands stand for what is offered now, and a press that comes too late is still told", async () => {
  const { offers, all } = await open(), commands = new Map<string, { checkCallback(asks: boolean): boolean }>(), signs = new Set<string>(), ran: string[] = [];
  const app = { commands: { commands: {} }, hotkeyManager: {}, workspace: { leftRibbon: { removeRibbonAction() {} } } };
  const plugin = {
    app, manifest: { id: "orbit" }, addCommand: (one: never) => { commands.set((one as { id: string }).id, one); }, removeCommand: (id: string) => { commands.delete(id); },
    addRibbonIcon: (_: string, name: string) => { signs.add(name); return { detach: () => { signs.delete(name); } }; },
  };
  const ways = new Ways(plugin as never, "en", () => offers, way => { ran.push(way.id); }), stand = () => [[...commands.keys()].sort(), [...signs].sort()];
  ways.show(all);
  assert.deepEqual(stand(), [["t.needy", "t.plain"], ["Needy", "Plain"]]);
  const kept = commands.get("t.plain")!;
  denied = ["t.plain"];
  assert.deepEqual([kept.checkCallback(true), kept.checkCallback(false), ran], [false, true, ["t.plain"]]);
  ways.show(all);
  assert.deepEqual(stand(), [["t.needy"], ["Needy"]]);
  denied = [];
  ways.show(all);
  assert.deepEqual(stand(), [["t.needy", "t.plain"], ["Needy", "Plain"]]);
  ways.show([]);
  assert.deepEqual(stand(), [[], []]);
});

test("the ribbon has three signs and no module adds a fourth: the board, the inbox and AlphainO", () => {
  const signs = modules.flatMap(({ of }) => (of.gives ?? []).flatMap(({ id, data }) => (data as { readonly kind?: string } | null)?.kind === "ribbon" ? [id] : []));
  assert.deepEqual(signs.sort(), ["alphaino.ribbon", "board.ribbon", "inbox.ribbon"]);
});
test("the way back is the one sign that only shows something, and none where several could be it or it is not offered", async () => {
  const { offers, all, named } = await open(), sign = named("t.plain-sign");
  assert.equal(frontOf(offers, all, "t"), undefined);
  assert.equal(frontOf(offers, [sign, named("t.plain")], "t")?.id, "t.plain-sign");
  assert.equal(frontOf(offers, [sign], "other"), undefined);
  denied = ["t.plain"];
  assert.equal(frontOf(offers, [sign], "t"), undefined);
});

test("lines of a menu keep their own names, stand in their order and know what the menu belongs to", async () => {
  const { world, offers, all } = await open(), lines = linesOf(offers, all, "task", { id: "T-1" }, async (way, about) => { await run(ask(offers, way, about)); });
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
  assert.deepEqual([new Refusal("cancelled", "the job was stopped"), new Refusal("stopped", "stopped"), new Refusal("over", "over"), new Refusal("failed", "raw")].map(isQuiet), [true, true, true, false]);
  assert.deepEqual(["team/orbit-board/command/new-task", "x"].map(oldCommand), ["orbit-board:new-task", undefined]);
});

test("a command that needs a note is offered only with one, and its operation gets it where it takes one", async () => {
  const { world, offers, named } = await open(), way = named("t.plain"), about = (invokes: typeof plain | typeof touch | typeof batch) => ({ ...way, data: { ...way.data, invokes, needs: "note" as const } }) as AnyWay;
  const without = ask({ ...offers, note: null }, about(touch));
  assert.ok(without instanceof Refusal && without.says.en === "Open a note first.");
  await world.finish(run(ask({ ...offers, note: "A.md" }, about(touch))));
  await world.finish(run(ask({ ...offers, note: "A.md" }, about(plain))));
  await world.finish(run(ask({ ...offers, note: "A.md" }, about(batch))));
  assert.deepEqual(did.splice(0), [{ path: "A.md" }, {}, { paths: ["A.md"] }]);
});

test("a command that lacks only an open note or link stays with Obsidian; one that is not allowed goes", async () => {
  const { offers, named } = await open(), commands = new Map<string, { checkCallback(asks: boolean): boolean }>(), ran: string[] = [];
  const plugin = { app: { commands: { commands: {} }, hotkeyManager: {} }, addCommand: (one: never) => { commands.set((one as { id: string }).id, one); }, removeCommand: (id: string) => { commands.delete(id); } };
  const way = named("t.plain"), needs = { ...way, data: { ...way.data, invokes: touch, needs: "note" } } as AnyWay;
  let note: string | null = null, link: Offers["link"] = null;
  let linkReads = 0;
  const ways = new Ways(plugin as never, "en", () => ({ ...offers, note, get link() { linkReads++; return link; } }), way => { ran.push(way.id); });
  ways.show([needs]);
  const kept = commands.get("t.plain")!;
  assert.deepEqual([kept.checkCallback(true), kept.checkCallback(false), ran], [false, true, ["t.plain"]]);
  denied = ["no-note", "B.md"];
  note = "A.md";
  ways.show([needs]);
  assert.deepEqual([commands.get("t.plain") === kept, kept.checkCallback(true)], [true, true]);
  note = "B.md";
  ways.show([needs]);
  assert.equal(commands.size, 0);
  denied = ["t.touch"];
  for (note of ["A.md", null]) {
    ways.show([needs]);
    assert.equal(commands.size, 0);
  }
  const inspect = { ...way, data: { ...way.data, invokes: touchLink, needs: "link" } } as AnyWay;
  denied = [];
  note = "Plain.md";
  ways.show([inspect]);
  assert.equal(linkReads, 0);
  const current = commands.get(inspect.id)!;
  assert.equal(current.checkCallback(true), false);
  note = "Small.md";
  link = { path: note, line: 4 };
  assert.equal(current.checkCallback(true), true);
  denied = [touchLink.id];
  assert.equal(current.checkCallback(true), false);
  ways.show([inspect]);
  assert.equal(commands.size, 0);
});

test("an entry that was withdrawn is refused without a name, before its operation is asked", async () => {
  const { offers, named } = await open(), way = named("t.plain"), later = { ...way, data: { ...way.data, when: { module: { id: "gone" } } } } as AnyWay;
  assert.equal(goes(offers, way) instanceof Refusal, false);
  denied = ["t.plain"];
  const found = goes(offers, later);
  assert.ok(found instanceof Refusal && found.says.en === "That can't be used here now.");
});

test("a command begins with the hotkey of the person, else with its own, and with none while an old command still has it", async () => {
  const { named } = await open(), way = named("t.plain"), at = { ...way, data: { ...way.data, hotkey: "Mod+Shift+M", replaces: ["team/orbit-old/command/say"] } } as AnyWay, nine = { modifiers: ["Mod" as const], key: "9" };
  const defaults = { "editor:toggle": [{ modifiers: ["Shift" as const, "Mod" as const], key: "m" }] };
  assert.deepEqual(hotkeysOf(at, {}, {}, defaults), []);
  assert.deepEqual(hotkeysOf(at, {}, { "editor:toggle": [] }, defaults), [{ modifiers: ["Mod", "Shift"], key: "M" }]);
  assert.deepEqual(hotkeysOf(at, {}), [{ modifiers: ["Mod", "Shift"], key: "M" }]);
  assert.deepEqual(hotkeysOf(at, {}, { "orbit-old:say": [nine] }), [nine]);
  assert.deepEqual(hotkeysOf(at, {}, { "orbit-old:say": [] }), []);
  assert.deepEqual(hotkeysOf(at, { "orbit-old:say": {} }), []);
  assert.deepEqual(hotkeysOf(at, {}, { "other:act": [nine, { modifiers: ["Shift", "Mod"], key: "m" }] }), []);
  assert.deepEqual(hotkeysOf(at, {}, { "other:act": [{ modifiers: ["Mod"], key: "M" }] }), [{ modifiers: ["Mod", "Shift"], key: "M" }]);
});

test("a menu way with several places works for file, folder and files-multi, and files-multi omits single-path operations", async () => {
  const { world, offers, all } = await open();
  const press = async (way: AnyWay, about: unknown) => { await run(ask(offers, way, about as never)); };
  const fileLines = linesOf(offers, all, "file", { path: "A.md" }, press);
  const folderLines = linesOf(offers, all, "folder", { path: "Notes" }, press);
  const multiLines = linesOf(offers, all, "files-multi", { paths: ["A.md", "B.md"] }, press);
  assert.deepEqual(fileLines.map(({ id }) => id), ["t.one-path", "t.many-paths"]);
  assert.deepEqual(folderLines.map(({ id }) => id), ["t.one-path", "t.many-paths", "t.folder-only"]);
  assert.deepEqual(multiLines.map(({ id }) => id), ["t.many-paths"]);
  for (const line of [...fileLines, ...folderLines, ...multiLines]) await world.finish(Promise.resolve(line.onPress({ event: new Event("click") } as never)));
  assert.deepEqual(did.splice(0), [{ path: "A.md" }, { paths: ["A.md"] }, { path: "Notes" }, { paths: ["Notes"] }, { folder: "Notes" }, { paths: ["A.md", "B.md"] }]);
});

test("a way with needs: link hands path and line from cursor or editor menu, and refuses without a link", { tags: ["card.link-rule"] }, async () => {
  const { world, offers, named } = await open();
  const base = named("t.plain");
  const linkWay = { ...base, data: { ...base.data, invokes: touchLink, needs: "link" as const } } as AnyWay;
  const without = ask({ ...offers, link: null }, linkWay);
  assert.ok(without instanceof Refusal && without.reason === "missing");
  await world.finish(run(ask({ ...offers, link: { path: "A.md", line: 4 } }, linkWay)));
  await world.finish(run(ask({ ...offers, link: null }, linkWay, { path: "B.md", line: 7 })));
  assert.deepEqual(did.splice(0), [{ path: "A.md", line: 4 }, { path: "B.md", line: 7 }]);
});

test("fits hides a menu line when false or throwing, rechecks each open, requires all files, and commands still run to say why", async () => {
  const { offers, named } = await open(), reported: string[] = [];
  const baseReport = offers.orbit.report.bind(offers.orbit);
  offers.orbit.report = (where, error) => { reported.push(where); baseReport(where, error); };
  let allow = false, calls = 0;
  const menuWay = { ...named("t.plain"), data: { kind: "menu", at: "file", invokes: touch, fits: (about, look) => { calls += 1; assert.equal(typeof look.all, "function"); return allow && (about as { path?: string })?.path !== "bad.md"; } } } as AnyWay;
  assert.equal(linesOf(offers, [menuWay], "file", { path: "good.md" }, async () => {}).length, 0);
  allow = true;
  assert.equal(linesOf(offers, [menuWay], "file", { path: "good.md" }, async () => {}).length, 1);
  assert.equal(calls, 2);
  assert.equal(linesOf(offers, [menuWay], "file", { path: "bad.md" }, async () => {}).length, 0);
  const multiWay = { ...menuWay, data: { ...menuWay.data, at: "files", invokes: many } } as AnyWay;
  assert.equal(linesOf(offers, [multiWay], "files", { paths: ["good.md", "ok.md"] }, async () => {}).length, 1);
  assert.equal(linesOf(offers, [multiWay], "files", { paths: ["good.md", "bad.md"] }, async () => {}).length, 0);
  assert.equal(linesOf(offers, [multiWay], "files", { paths: [] }, async () => {}).length, 0);
  const throwing = { ...menuWay, id: "t.boom", data: { ...menuWay.data, fits: () => { throw new Error("boom"); } } } as AnyWay;
  assert.equal(linesOf(offers, [throwing], "file", { path: "good.md" }, async () => {}).length, 0);
  assert.deepEqual(reported, ["t.boom"]);
  const cmd = { ...named("t.plain"), data: { kind: "command", invokes: touch, needs: "note", fits: () => false } } as AnyWay;
  const commands = new Map<string, { checkCallback(asks: boolean): boolean }>(), ran: string[] = [];
  const plugin = { app: { commands: { commands: {} }, hotkeyManager: {} }, addCommand: (one: never) => { commands.set((one as { id: string }).id, one); }, removeCommand: (id: string) => { commands.delete(id); } };
  const ways = new Ways(plugin as never, "en", () => ({ ...offers, note: "good.md" }), way => { ran.push(way.id); });
  ways.show([cmd]);
  const kept = commands.get("t.plain")!;
  assert.deepEqual([kept.checkCallback(true), kept.checkCallback(false), ran], [true, true, ["t.plain"]]);
  const why = goes({ ...offers, note: "good.md" }, cmd);
  assert.ok(why instanceof Refusal && why.says.en.includes("does not apply here"));
});

test("a grouped menu keeps declared direct entries in order, puts the rest under one Orbit submenu in its sections, and leaves danger in danger", async () => {
  type FakeItem = {
    label: string; icon?: string; section?: string; warning?: boolean; checked?: boolean; click?: () => void; submenu?: FakeItem[];
    setTitle(t: string): FakeItem; setIcon(i: string): FakeItem; setSection(s: string): FakeItem; setWarning(w: boolean): FakeItem; setChecked(value: boolean): FakeItem;
    setSubmenu(): FakeMenu; onClick(cb: (event: Event) => void): FakeItem;
  };
  type FakeMenu = { items: FakeItem[]; sections: string[]; hidden: (() => void)[]; addItem(cb: (item: FakeItem) => void): FakeMenu; addSections(s: readonly string[]): FakeMenu; onHide(cb: () => void): void };
  const makeMenu = (): FakeMenu => {
    const menu: FakeMenu = {
      items: [], sections: [], hidden: [],
      addItem(cb) {
        const ownSub: FakeItem[] = [];
        const item: FakeItem = {
          label: "", section: "", submenu: ownSub,
          setTitle(t) { this.label = t; return this; }, setIcon(i) { this.icon = i; return this; },
          setSection(s) { this.section = s; return this; }, setWarning(w) { this.warning = w; return this; },
          setChecked(value) { this.checked = value; return this; },
          setSubmenu() { const sub = makeMenu(); sub.items = ownSub; return sub; },
          onClick(cb) { this.click = cb as (() => void); return this; },
        };
        cb(item); this.items.push(item); return this;
      },
      addSections(s) { this.sections.push(...s); return this; },
      onHide(cb) { this.hidden.push(cb); },
    };
    return menu;
  };
  const language = state<"zh" | "en">("en");
  const pressed: string[] = [];
  const line = (id: string, extra: { direct?: boolean; menuGroup?: number; menuOrder?: number; order?: number; section?: string } = {}) => ({
    id, label: [id + "-zh", id] as readonly [string, string], section: (extra.section ?? "change") as never,
    order: extra.order, direct: extra.direct, menuGroup: extra.menuGroup, menuOrder: extra.menuOrder,
    onPress: () => { pressed.push(id); },
  });
  const menu = makeMenu();
  const direct = ["d1", "d2", "d3", "d4", "d5"].map((id, i) => line(id, { direct: true, menuOrder: (i + 1) * 10 }));
  const rest = [
    line("s5", { menuGroup: 5, menuOrder: 10, section: "share" }),
    line("s1b", { menuGroup: 1, menuOrder: 20, section: "open" }),
    line("s2a", { menuGroup: 2, menuOrder: 10 }),
    { ...line("s1a", { menuGroup: 1, menuOrder: 10, section: "open" }), checked: true },
    line("s3a", { menuGroup: 3, order: -2, section: "open" }),
    line("s3b", { menuGroup: 3, order: -1, section: "open" }),
    line("s3c", { menuGroup: 3, section: "open" }),
    line("s4a", { menuGroup: 4, order: 42 }),
  ];
  const danger = [line("kill", { section: "danger" })];
  intoMenu(menu as never, [[...direct], ...arrange(rest as never), danger], language, l => { pressed.push(l.id); });
  assert.deepEqual(menu.items.map(item => item.label), [...direct.map(l => l.id), "Orbit", "kill"]);
  assert.equal(menu.items.filter(item => item.label === "Orbit").length, 1);
  const orbitItem = menu.items.at(-2)!;
  assert.equal(orbitItem.icon, "orbit-mark");
  const sub = orbitItem.submenu!;
  assert.deepEqual(sub.filter(item => item.checked).map(item => item.label), ["s1a"]);
  assert.deepEqual(sub.map(item => item.label), ["s1a", "s1b", "s2a", "s3a", "s3b", "s3c", "s4a", "s5"]);
  const sections = [...new Set(sub.map(item => item.section))];
  assert.equal(sections.length, 5);
  assert.deepEqual(sub.map(item => item.section), [sections[0], sections[0], sections[1], sections[2], sections[2], sections[2], sections[3], sections[4]]);
  assert.equal(menu.items.at(-1)!.section, "danger");
  assert.equal(menu.items.at(-1)!.warning, true);
  sub[2]!.click!();
  assert.deepEqual(pressed, ["s2a"]);
  language.value = "zh";
  assert.equal(menu.items[0]!.label, "d1-zh");
  assert.equal(sub[0]!.label, "s1a-zh");
  for (const hide of menu.hidden) hide();

  const small = makeMenu();
  intoMenu(small as never, arrange(Array.from({ length: 6 }, (_, i) => line("flat" + i, { order: i }) as never)), language, () => {});
  assert.equal(small.items.some(item => item.label === "Orbit"), false);
  assert.equal(small.items.length, 6);
});
