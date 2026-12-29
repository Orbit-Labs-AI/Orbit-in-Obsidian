import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { contract, dialog, implement, offer, Orbit, switchModule, updateSettings, type Module, type Setting } from "../../../src/kernel/index.ts";
import { beginStart, finishStart, start, settingsTab, startsWithOrbit, type SettingsTab, type TabGroup } from "../../../src/contracts/config.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { firstLines, introWords, paletteWords } from "../../../src/modules/config/start.ts";
import { explained, settingsStay } from "../../../src/modules/config/stay.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { Device, World } from "../../kit/world/world.ts";
import { cards, holds, teamModules } from "./registered.ts";

const register = readFileSync(new URL("../../../scripts/settings/register.jsonl", import.meta.url), "utf8").trim().split("\n").map(line => JSON.parse(line) as unknown);
const modules = [...own.filter(({ of }) => of.id !== "ui"), ...cards(register), holds(register, "ui", "UI"), holds(register, "telemetry", "Usage")];

async function open(person?: string, kind: "team" | "solo" = "solo") {
  const all = [...modules, ...teamModules];
  const world = new World(5), mac = new Device(world, all, person), opened: unknown[] = [];
  let groups: readonly TabGroup[] = [], fills = 0;
  const tab: SettingsTab = { device: { form: "computer", carrier: null }, fill(next) { groups = next; fills += 1; }, refresh() {}, settle() {}, close() {}, async open(path, row) { opened.push([path, row]); } };
  let orbit!: Orbit;
  const ui = { host: { report() {}, language: { peek: () => "en", subscribe: () => () => {} } }, stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), pressed: () => orbit.press(), note: { peek: () => null }, lines: () => [] } as unknown as Screens;
  orbit = await world.finish(Orbit.open(mac.host(), all, { ...mac.setup(), workspace: { kind, name: "" }, services: [offer(screens, { for: () => ui }), offer(settingsTab, { for: () => tab })] }));
  orbit.me.items(startsWithOrbit, () => {});
  await world.finish(orbit.still());
  return { world, orbit, opened, pages: () => groups.flatMap(({ rows }) => rows.map(({ id }) => id)), fills: () => fills,
    rows: (page: string) => groups.flatMap(({ rows }) => rows).flatMap(row => row.id === page && "groups" in row ? row.groups.flatMap(({ rows }) => rows.map(({ id }) => id)) : []) };
}

test("Features leaves out team-only modules and what depends on them, but not in a team", { tags: ["runtime.shared-engines"] }, async () => {
  for (const kind of ["solo", "team"] as const) {
    const { rows } = await open("me", kind);
    assert.deepEqual(rows("features").filter(id => /team-access|roster/.test(id)), kind === "team" ? ["feature:team-access", "feature:roster"] : []);
  }
});

test("the settings stand on the real kernel as soon as it runs, and config.open leads to a page and a sentence", { tags: ["config.unified-settings"] }, async () => {
  const { world, orbit, opened, pages, rows } = await open();
  assert.deepEqual(pages(), ["orbit.find", "general", "features", "sync", "files", "writing", "notify", "agents", "identity", "maintenance"]);
  assert.ok(rows("sync").includes("part:obsidian-sync.state"));
  assert.ok(rows("files").includes("split.layout"));
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "writing", setting: "card.fetch-online" }));
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "files", setting: "split.layout" }));
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "files", setting: "lifecycle.archive-days" }));
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "files", setting: "document.excluded-folders" }));
  assert.deepEqual(opened, [[["writing"], "card.fetch-online"], [["files"], "split.layout"], [["files"], "lifecycle.archive-days"], [["files"], "document.excluded-folders"]]);
});

for (const person of ["me", "lin"]) test(`the nearest layer decides for ${person}: this device, then me, then the team, then the default`, { tags: ["config.unified-settings"] }, async () => {
  const { world, orbit } = await open(person), width = modules.flatMap(({ of }) => Array.isArray(of.settings) ? of.settings as Setting[] : []).find(({ id }) => id === "card.paste-as-card")!;
  const from = () => { const { value, from, team } = explained(orbit.me, width as never, true); return [value, from, team]; };
  const set = (value: boolean | null, layer: "team" | "person" | "device") => world.finish(orbit.me.call(updateSettings, { set: { [width.id]: value }, for: layer }));
  assert.deepEqual(from(), [true, "normal", undefined]);
  await set(false, "team");
  assert.deepEqual(from(), [false, "team", undefined]);
  await set(true, "person");
  assert.deepEqual(from(), [true, "person", false]);
  await set(false, "device");
  assert.deepEqual(from(), [false, "device", false]);
  await set(null, "device");
  await set(null, "person");
  assert.deepEqual(from(), [false, "team", undefined]);
});

test("a feature that is only started draws no page again; one that is switched off leaves one line in the place of its settings", { tags: ["runtime.switch-modules", "config.unified-settings"] }, async () => {
  const { world, orbit, fills, rows } = await open(), before = fills();
  await world.finish(orbit.me.call(orbit.named("card.refresh"), {}).then(() => {}, () => {}));
  await world.finish(orbit.still());
  assert.equal(fills(), before);
  await world.finish(orbit.me.call(switchModule, { module: "card", on: false, for: "device" }, { press: orbit.press() }));
  await world.finish(orbit.still());
  assert.ok(fills() > before);
  assert.deepEqual(rows("writing"), ["writing.what", "off:card", "export.replace-builtin-pdf", "writing.advanced"]);
});

const here = (orbit: Orbit) => { const { told, on, shown, seen } = orbit.me.get(start, "here")!; return { told, on, shown, seen: Boolean(seen) }; };

test("the first page comes once; if Obsidian ends before it is closed it comes once more, and never a third time", { tags: ["host.offline-default"] }, async () => {
  const { world, orbit } = await open(), settings = ["ui.language", "telemetry.send"], begin = async () => (await world.finish(orbit.me.call(beginStart, { settings }))).out.show;
  assert.deepEqual(here(orbit), { told: [], on: settings, shown: 1, seen: false });
  assert.equal(await begin(), true);
  assert.equal(await begin(), false);
  assert.deepEqual(here(orbit), { told: [], on: settings, shown: 2, seen: false });
});

test("closed by the person, only what stood there counts as told, and an update brings the page once more with what is new", async () => {
  const { world, orbit } = await open(), begin = async (...settings: string[]) => (await world.finish(orbit.me.call(beginStart, { settings }))).out;
  await world.finish(orbit.me.call(finishStart, { settings: ["ui.language"] }));
  assert.deepEqual(here(orbit), { told: ["ui.language"], on: [], shown: 0, seen: true });
  assert.equal((await begin("ui.language")).show, false);
  assert.deepEqual(await begin("ui.language", "telemetry.send"), { show: true, again: true, settings: ["telemetry.send"] });
  await world.finish(orbit.me.call(finishStart, { settings: ["telemetry.send"] }));
  assert.deepEqual(here(orbit).told, ["ui.language", "telemetry.send"]);
  assert.equal((await begin("telemetry.send", "ui.language")).show, false);
});

test("a page without any setting is over too when it is closed, and agents may call beginStart and finishStart without asking", async () => {
  assert.equal(beginStart.agent, "may");
  assert.equal(finishStart.agent, "may");
  const { world, orbit } = await open("ada"), agent = orbit.as({ person: "ada", agent: { id: "helper" } }, "agent");
  const expect = () => [orbit.me.get(start, "here")!.$.revision];
  const started = await world.finish(agent.call(beginStart, { settings: [] }, { expect: expect() }));
  assert.equal(started.out.show, true);
  await world.finish(agent.call(finishStart, { settings: [] }, { expect: expect() }));
  assert.equal((await world.finish(agent.call(beginStart, { settings: [] }, { expect: expect() }))).out.show, false);
});

test("the first page speaks of underlined words only where there are some, also after an update that brings a choice in pictures", async () => {
  const setting = { first: 10, id: "ui.language", setting: {} as never, feature: { zh: "界面", en: "UI" } }, choice = { first: 20, id: "ui.look", part: {} as never };
  const underlined = (again: boolean, ...lines: Parameters<typeof introWords>[1]) => introWords(again, lines).map(words => /带下划线的词|underlined word/.test(words));
  for (const again of [false, true]) {
    assert.deepEqual([underlined(again, setting), underlined(again, setting, choice)], [[true, true], [true, true]]);
    assert.deepEqual([underlined(again, choice), underlined(again)], [[false, false], [false, false]]);
  }
  assert.notDeepEqual(introWords(true, [choice]), introWords(false, [choice]));
});

test("the first page holds the settings that are marked for it, in their order, and none of a module that is off", async () => {
  const { orbit } = await open(), stay = settingsStay(orbit.me, { device: { form: "computer", carrier: null }, pressed: () => undefined, open: async () => {}, note: () => null });
  const all = modules.map(({ of }) => ({ id: of.id, name: of.name!, what: of.name!, state: "idle" as const, takes: [], settings: of.settings as never }));
  assert.deepEqual(firstLines(stay, all, []).map(({ id }) => id), ["ui.language", "telemetry.send"]);
  assert.deepEqual(firstLines(stay, all.map(one => one.id === "ui" ? { ...one, state: "off" as const } : one), []).map(({ id }) => id), ["telemetry.send"]);
  assert.deepEqual(paletteWords(1), ["以后可以在命令面板里输入 Orbit 找到它。", "Later you find it in the command palette, under Orbit."]);
  assert.deepEqual(paletteWords(2), ["以后可以在命令面板里输入 Orbit 找到它们。", "Later you find them in the command palette, under Orbit."]);
});

test("Features lists only modules with a reachable view, command, setting, or sign, never dialog-only or empty modules like Accounts", async () => {
  const dialogOnly = contract({
    id: "dialog-only",
    name: { zh: "仅弹窗", en: "Dialog only" },
    gives: [dialog({ id: "dialog-only.open", feature: "dialog-only.open", name: { zh: "弹窗", en: "Dialog" }, icon: "box", size: "small" })],
  });
  const emptyMod = contract({ id: "empty-mod", name: { zh: "空模块", en: "Empty module" } });
  const extra: readonly Module[] = [
    { of: dialogOnly, load: async () => ({ default: implement(dialogOnly, () => ({ gives: { "dialog-only.open": () => {} } })) }) },
    { of: emptyMod, load: async () => ({ default: implement(emptyMod, () => ({})) }) },
  ];
  const all = [...modules, ...teamModules, ...extra];
  const world = new World(5), mac = new Device(world, all, "me");
  let groups: readonly TabGroup[] = [];
  const tab: SettingsTab = { device: { form: "computer", carrier: null }, fill(next) { groups = next; }, refresh() {}, settle() {}, close() {}, async open() {} };
  let checkOrbit!: Orbit;
  const ui = { host: { report() {}, language: { peek: () => "en", subscribe: () => () => {} } }, stay: (signal: AbortSignal) => checkOrbit.stay(checkOrbit.me, signal), pressed: () => checkOrbit.press(), note: { peek: () => null }, lines: () => [] } as unknown as Screens;
  checkOrbit = await world.finish(Orbit.open(mac.host(), all, { ...mac.setup(), workspace: { kind: "solo", name: "" }, services: [offer(screens, { for: () => ui }), offer(settingsTab, { for: () => tab })] }));
  checkOrbit.me.items(startsWithOrbit, () => {});
  await world.finish(checkOrbit.still());
  const listed = groups.flatMap(({ rows }) => rows).flatMap(row => row.id === "features" && "groups" in row ? row.groups.flatMap(({ rows }) => rows.map(({ id }) => id)) : []);
  assert.equal(listed.includes("feature:auth"), false, "dialog-only Accounts must not be listed");
  assert.equal(listed.includes("feature:dialog-only"), false, "dialog-only module must not be listed");
  assert.equal(listed.includes("feature:empty-mod"), false, "empty module must not be listed");
  assert.equal(listed.includes("feature:anchor"), false, "internal-only Anchor module must not be listed");
  assert.equal(listed.includes("feature:context"), false, "internal-only Context module must not be listed");
  for (const id of ["board", "inbox", "comment", "diagram", "task", "layout", "model", "alphaino", "obsidian-sync", "agent"]) {
    assert.ok(listed.includes(`feature:${id}`), `reachable module ${id} should be listed in features`);
  }
  const { orbit } = await open("me", "solo");
  const phoneStay = settingsStay(orbit.me, { device: { form: "phone", carrier: null }, pressed: () => undefined, open: async () => {}, note: () => null });
  const deskStay = settingsStay(orbit.me, { device: { form: "computer", carrier: null }, pressed: () => undefined, open: async () => {}, note: () => null });
  const readModules = (s: ReturnType<typeof settingsStay>) => {
    let found: readonly { readonly id: string; readonly reachable?: boolean }[] = [];
    const stop = s.modules(list => { found = list; });
    stop();
    return found;
  };
  const [phoneMods, deskMods] = [readModules(phoneStay), readModules(deskStay)];
  assert.equal(phoneMods.find(m => m.id === "auth")?.reachable, false);
  assert.equal(deskMods.find(m => m.id === "auth")?.reachable, false);
  assert.equal(deskMods.find(m => m.id === "board")?.reachable, undefined);
});
