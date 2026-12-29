import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { offer, Orbit, switchModule, updateSettings, type Setting } from "../../../src/kernel/index.ts";
import { beginStart, finishStart, start, settingsTab, startsWithOrbit, type SettingsTab, type TabGroup } from "../../../src/contracts/config.ts";
import { approvals, createApproval, deleteApproval } from "../../../src/contracts/tool.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { firstLines, introWords, paletteWords } from "../../../src/modules/config/start.ts";
import { instructions } from "../../../src/contracts/alphaino.ts";
import { scopeWords } from "../../../src/modules/config/sentence.ts";
import { explained, settingsStay } from "../../../src/modules/config/stay.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { Device, World } from "../../kit/world/world.ts";
import { cards, holds, teamModules } from "./registered.ts";

const register = readFileSync(new URL("../../../scripts/settings/register.jsonl", import.meta.url), "utf8").trim().split("\n").map(line => JSON.parse(line) as unknown);
const modules = [...own.filter(({ of }) => of.id !== "ui" && of.id !== "access"), ...cards(register), holds(register, "ui", "UI"), holds(register, "telemetry", "Usage")];

async function open(person?: string, kind: "team" | "solo" = "solo") {
  const all = [...modules, ...teamModules];
  const world = new World(5), mac = new Device(world, all, person, { privacy: { tell() {} } }), opened: unknown[] = [];
  let groups: readonly TabGroup[] = [], fills = 0;
  const tab: SettingsTab = { device: { form: "computer", carrier: null }, fill(next) { groups = next; fills += 1; }, refresh() {}, settle() {}, close() {}, async open(path, row) { opened.push([path, row]); } };
  let orbit!: Orbit;
  const ui = { host: { report() {}, language: { peek: () => "en", subscribe: () => () => {} } }, stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), pressed: () => orbit.press(), note: { peek: () => null }, lines: () => [] } as unknown as Screens;
  orbit = await world.finish(Orbit.open(mac.host(), all, { ...mac.setup(), workspace: { kind, name: "" }, services: [offer(screens, { for: () => ui }), offer(settingsTab, { for: () => tab })] }));
  orbit.me.items(startsWithOrbit, () => {});
  await world.finish(orbit.still());
  return { world, orbit, disk: mac.disk, opened, pages: () => groups.flatMap(({ rows }) => rows.map(({ id }) => id)), fills: () => fills,
    rows: (page: string) => groups.flatMap(({ rows }) => rows).flatMap(row => row.id === page && "groups" in row ? row.groups.flatMap(({ rows }) => rows.map(({ id }) => id)) : []) };
}

test("AlphainO instructions in a team stay with their owner, including a reset", { tags: ["alphaino.instructions"] }, async () => {
  const { world, orbit, disk } = await open("lin", "team");
  const words = "Keep my private wording intact.";
  const set = (value: string | null) => world.finish(orbit.me.call(updateSettings, { for: "person", set: { [instructions.id]: value } }));
  const result = await set(words);
  assert.equal(disk.names().some(path => disk.peek(path)?.includes(words)), false);
  assert.equal(JSON.stringify(result.out ?? null).includes(words), false);
  assert.equal(orbit.me.setting(instructions), words);
  assert.equal(explained(orbit.me, instructions as never, true).from, "person");
  assert.deepEqual(scopeWords(instructions as never, { kind: "team", name: "Harbour", role: "member" }), ["仅自己可见", "Only you"]);
  await set(null);
  assert.equal(orbit.me.setting(instructions), "");
  assert.equal(explained(orbit.me, instructions as never, true).from, "normal");
});

test("Features leaves out team-only modules and what depends on them, but not in a team", { tags: ["runtime.shared-engines"] }, async () => {
  for (const kind of ["solo", "team"] as const) {
    const { rows } = await open("me", kind);
    assert.deepEqual(rows("features").filter(id => /access|roster/.test(id)), kind === "team" ? ["feature:access", "feature:roster"] : []);
  }
});

test("the settings stand on the real kernel as soon as it runs, and config.open leads to a page and a sentence", { tags: ["config.unified-settings"] }, async () => {
  const { world, orbit, opened, pages, rows } = await open();
  assert.deepEqual(pages(), ["orbit.find", "general", "features", "sync", "files", "writing", "notify", "agents", "identity", "maintenance"]);
  assert.ok(rows("sync").includes("part:obsidian-sync.state"));
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "writing", setting: "card.fetch-online" }));
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "files", setting: "lifecycle.archive-days" }));
  assert.deepEqual(opened, [[["writing"], "card.fetch-online"], [["files"], "lifecycle.archive-days"]]);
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

test("settingsStay.invoke preserves the saw-time revision in expect and refuses missing or stale revisions", async () => {
  const { world, orbit } = await open();
  const stay = settingsStay(orbit.me, { device: { form: "computer", carrier: null }, pressed: () => orbit.press(), open: async () => {}, note: () => null });
  await world.finish(orbit.me.call(createApproval, { agent: "alphaino", rule: { kind: "ask", operation: "task.create" } }, { press: orbit.press() }));
  await world.finish(orbit.me.call(createApproval, { agent: "codex", rule: { kind: "ask", operation: "task.create" } }, { press: orbit.press() }));
  const [first, second] = [...orbit.me.all(approvals)];
  assert.ok(first && second);
  await assert.rejects(
    () => world.finish(stay.invoke!({ by: deleteApproval, input: { approval: first.approval } })),
    (error: { code?: string }) => error.code === "unseen",
  );
  await assert.rejects(
    () => world.finish(stay.invoke!({ by: deleteApproval, input: { approval: first.approval }, expect: second.$.revision })),
    (error: { code?: string }) => error.code === "unseen",
  );
  const parsed = JSON.parse(first.$.revision) as [string, string, Record<string, string>, string];
  const stale = JSON.stringify([parsed[0], parsed[1], parsed[2], parsed[3] + "-stale"]) as typeof first.$.revision;
  await assert.rejects(
    () => world.finish(stay.invoke!({ by: deleteApproval, input: { approval: first.approval }, expect: stale })),
    (error: { code?: string }) => error.code === "changed" || error.code === "stale",
  );
  await world.finish(stay.invoke!({ by: deleteApproval, input: { approval: first.approval }, expect: first.$.revision }));
  assert.equal([...orbit.me.all(approvals)].length, 1);
});
