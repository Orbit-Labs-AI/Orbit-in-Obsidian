import assert from "node:assert/strict";
import { verifiedGit } from "../guard/team-fixtures.ts";
import { allSettings } from "../../../scripts/settings/all.ts";
import { test } from "node:test";
import { contract, dialog, flag, implement, offer, one, operation, Orbit, orNull, setting, shape, switchModule, text, updateSettings, type Module, type Setting } from "../../../src/kernel/index.ts";
import { beginStart, finishStart, start, settingsTab, startsWithOrbit, obsidianSettings, shareObsidianFile, type ModuleState, type ObsidianFilesPort, type SettingsTab, type TabGroup } from "../../../src/contracts/config.ts";
import { deletionLimit } from "../../../src/contracts/guard.ts";
import { importMaintainers } from "../../../src/contracts/guard-team.ts";
import { lookupOldSetting } from "../../../src/shared/old-settings.ts";
import { createObsidianSettings } from "../../../src/platform/services/obsidian-settings.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { firstLines, introWords } from "../../../src/modules/config/start.ts";
import { listed, switchOffNotice } from "../../../src/modules/config/switches.ts";
import { approvals, createApproval, deleteApproval } from "../../../src/contracts/tool.ts";
import { instructions } from "../../../src/contracts/alphaino.ts";
import { scopeWords } from "../../../src/modules/config/sentence.ts";
import { explained, settingsStay } from "../../../src/modules/config/stay.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { cards, holds, teamModules } from "./registered.ts";

const register = allSettings();
const extra = [...cards(register), holds(register, "ui", "UI"), holds(register, "telemetry", "Usage")];
const drop = new Set(extra.map(({ of }) => of.id));
const modules = [...own.filter(({ of }) => !drop.has(of.id)), ...extra];

async function open(person?: string, kind: "team" | "solo" = "solo", files?: ObsidianFilesPort, maintained = false) {
  const all = [...modules, ...teamModules];
  const world = new World(5), mac = new Device(world, all, person, { privacy: { tell() {} } }), opened: unknown[] = [];
  let groups: readonly TabGroup[] = [], fills = 0;
  const tab: SettingsTab = { device: { form: "computer", carrier: null }, fill(next) { groups = next; fills += 1; }, refresh() {}, settle() {}, close() {}, async open(path, row) { opened.push([path, row]); } };
  let orbit!: Orbit;
  const ui = { host: { report() {}, language: { peek: () => "en", subscribe: () => () => {} } }, stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), pressed: () => orbit.press(), note: { peek: () => null }, lines: () => [] } as unknown as Screens;
  orbit = await world.finish(Orbit.open(mac.host(), all, { ...mac.setup(), workspace: { kind, name: "" }, ...(files && { environment: { role: "maintainer" as const } }), services: [...maintained && person ? [verifiedGit(person)] : [], offer(screens, { for: () => ui }), offer(settingsTab, { for: () => tab }), ...(files ? [offer(obsidianSettings, files)] : [])] }));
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

test("the real config module applies delivered app settings through the host port without a manual sync", { tags: ["config.obsidian-shared"] }, async t => {
  const data = new Map([[".custom/app.json", '{"strictLineBreaks":false}']]);
  const controller = new AbortController();
  const files = createObsidianSettings({ configDir: ".custom", adapter: {
    async stat(path) { return data.has(path) ? { type: "file", size: data.get(path)!.length, ctime: 0, mtime: 0 } : null; },
    async list() { return { files: [...data.keys()], folders: [] }; },
    async read(path) { return data.get(path)!; },
    async process(path, change) { const next = change(data.get(path)!); data.set(path, next); return next; },
    async write(path, content) { data.set(path, content); },
    async rename(from, to) { data.set(to, data.get(from)!); data.delete(from); },
    async remove(path) { data.delete(path); },
    async mkdir() {},
  } }, controller.signal);
  const { world, orbit } = await open("ada", "team", files);
  t.after(() => world.finish(orbit.close()));
  await world.finish(orbit.me.call(shareObsidianFile, { path: "app.json", content: '{"strictLineBreaks":true}' }));
  await world.finish(orbit.still());
  await world.run();
  assert.equal(JSON.parse(data.get(".custom/app.json")!).strictLineBreaks, false);
  await world.finish(orbit.me.call(importMaintainers.team, {
    key: "roster:team",
    record: { from: "orbit-sync", edition: "team", place: "Tools/obsidian/sync.json",
      values: { members: ["ada"], written: ["ada"], logins: { ada: "ada" }, genesis: null, source: "old" } },
  }, { press: orbit.press() }));
  await world.finish(orbit.still());
  assert.equal(JSON.parse(data.get(".custom/app.json")!).strictLineBreaks, true);
  await assert.rejects(files.write(".custom/app.json", "{}", "before"), { code: "changed" });
  await assert.rejects(files.write(".custom/../app.json", "{}", undefined), { code: "invalid" });
  await assert.rejects(files.write(".custom/plugins/a/main.js", "{}", undefined), { code: "invalid" });
  await files.write(".custom/snippets/team.css", "body {}", undefined);
  await assert.rejects(files.write(".custom/snippets/team.css", "stale", undefined), { code: "changed" });
  assert.deepEqual([...data.keys()], [".custom/app.json", ".custom/snippets/team.css"]);
  assert.equal(data.get(".custom/snippets/team.css"), "body {}");
  controller.abort();
  await assert.rejects(files.read(".custom/app.json"), { name: "AbortError" });
});

test("the team has one member root for Identity and Split View and one template for weekly folders", { tags: ["config.member-folders", "identity.member-folders"] }, async t => {
  const { world, orbit, opened, pages } = await open("ada", "team", undefined, true);
  orbit.setRole("maintainer");
  t.after(() => world.finish(orbit.close()));
  const solo = await open();
  t.after(() => solo.world.finish(solo.orbit.close()));
  assert.ok(pages().includes("team"));
  assert.ok(!solo.pages().includes("team"));
  const old = (plugin: string, key: string) => {
    const match = lookupOldSetting("team", plugin, key);
    assert.ok(match?.kind === "mapped" && match.entry.for === "team");
    return match.entry.to;
  };
  const root = old("orbit-identity", "memberRoot"), weekly = old("orbit-identity", "weeklyFolder");
  assert.equal(old("orbit-split-explorer", "memberRoot"), root);
  const paths = { [root]: "People", [weekly]: "{member}/Reports" };
  await world.finish(orbit.me.call(updateSettings, { set: paths, for: "team" }));
  const live = modules.flatMap(({ of }) => Array.isArray(of.settings) ? of.settings as Setting[] : []).filter(s => s.id in paths);
  assert.deepEqual(Object.fromEntries(live.map(s => [s.id, orbit.me.setting(s)])), paths);
  for (const s of live) {
    assert.equal(s.when?.workspace, "team");
    await world.finish(orbit.me.call(orbit.named("config.open"), { page: "team", setting: s.id }));
    await assert.rejects(world.finish(orbit.me.call(updateSettings, { set: { [s.id]: "../outside" }, for: "team" })), { code: "invalid" });
    await assert.rejects(world.finish(orbit.me.call(updateSettings, { set: { [s.id]: paths[s.id]! }, for: "person" })), { code: "invalid" });
  }
  assert.deepEqual(opened, [[["team"], root], [["team"], weekly]]);
});

test("Features leaves out team-only modules and what depends on them, but not in a team", { tags: ["runtime.shared-engines"] }, async () => {
  for (const kind of ["solo", "team"] as const) {
    const { rows } = await open("me", kind);
    assert.deepEqual(rows("features").filter(id => /fixture-(access|roster)/.test(id)), kind === "team" ? ["feature:fixture-access", "feature:fixture-roster"] : []);
  }
});

test("the settings stand on the real kernel as soon as it runs, and config.open leads to a page and a sentence", { tags: ["config.unified-settings"] }, async () => {
  const { world, orbit, opened, pages, rows } = await open();
  assert.deepEqual(pages(), ["orbit.find", "general", "sync", "features", "notify", "files", "writing", "github", "agents", "identity", "maintenance"]);
  assert.ok(rows("sync").includes("part:obsidian-sync.state"));
  assert.ok(rows("files").includes("split.layout"));
  assert.ok(rows("github").includes("part:forge.account"));
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "writing", setting: "card.fetch-online" }));
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "files", setting: "split.layout" }));
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "files", setting: "lifecycle.archive-days" }));
  await world.finish(orbit.me.call(orbit.named("config.open"), { page: "files", setting: "document.excluded-folders" }));
  assert.deepEqual(opened, [[["writing"], "card.fetch-online"], [["files"], "split.layout"], [["files"], "lifecycle.archive-days"], [["files"], "document.excluded-folders"]]);
});

for (const [person, kind] of [["me", "solo"], ["lin", "team"]] as const) test(`the nearest layer decides for ${person} (${kind}): this device, then me, then the team, then the default`, { tags: ["config.explain", "config.unified-settings"] }, async () => {
  const { world, orbit } = await open(person, kind, undefined, kind === "team"), width = modules.flatMap(({ of }) => Array.isArray(of.settings) ? of.settings as Setting[] : []).find(({ id }) => id === "card.paste-as-card")!;
  if (kind === "team") orbit.setRole("maintainer");
  const from = () => { const { value, from, team } = explained(orbit.me, width as never); return [value, from, team]; };
  const set = (value: boolean | null, layer: "team" | "person" | "device") => world.finish(orbit.me.call(updateSettings, { set: { [width.id]: value }, for: layer }));
  assert.deepEqual(from(), [true, "normal", undefined]);
  await set(false, "team");
  assert.deepEqual(from(), [false, "team", undefined]);
  await set(true, "person");
  assert.deepEqual(from(), [true, "person", kind === "team" ? false : undefined]);
  await set(false, "device");
  assert.deepEqual(from(), [false, "device", kind === "team" ? false : undefined]);
  await set(null, "device");
  await set(null, "person");
  assert.deepEqual(from(), [false, "team", undefined]);
});

test("the settings page shows a maintainer-only row once the person becomes a verified maintainer", { tags: ["config.unified-settings", "guard.private-folder"] }, async () => {
  const { world, orbit, fills, rows } = await open("lin", "team");
  assert.equal(rows("sync").includes("guard.private-folder"), false);
  const before = fills();
  orbit.setRole("maintainer");
  await world.finish(orbit.still());
  assert.ok(fills() > before);
  assert.equal(rows("sync").includes("guard.private-folder"), true);
});

test("a feature that is only started draws no page again; one that is switched off leaves one line in the place of its settings", { tags: ["runtime.switch-modules", "config.unified-settings"] }, async () => {
  const { world, orbit, fills, rows } = await open(), before = fills(), writing = rows("writing");
  await world.finish(orbit.me.call(orbit.named("card.refresh"), {}).then(() => {}, () => {}));
  await world.finish(orbit.still());
  assert.equal(fills(), before);
  await world.finish(orbit.me.call(switchModule, { module: "card", on: false, for: "device" }, { press: orbit.press() }));
  await world.finish(orbit.still());
  assert.ok(fills() > before);
  const after = rows("writing");
  assert.ok(writing.some(id => id.startsWith("card.")));
  assert.equal(after[0], "writing.lead");
  assert.ok(after.includes("off:card"));
  assert.ok(after.includes("export.replace-builtin-pdf"));
  assert.ok(after.includes("writing.advanced"));
  assert.ok(!after.some(id => id.startsWith("card.")));
});

const here = (orbit: Orbit) => { const { told, on, shown, seen } = orbit.me.get(start, "here")!; return { told, on, shown, seen: Boolean(seen) }; };

test("the first page comes once; if Obsidian ends before it is closed it comes once more, and never a third time", { tags: ["host.offline-default"] }, async () => {
  const { world, orbit } = await open(), settings = ["telemetry.send"], begin = async () => (await world.finish(orbit.me.call(beginStart, { settings }))).out.show;
  assert.deepEqual(here(orbit), { told: [], on: settings, shown: 1, seen: false });
  assert.equal(await begin(), true);
  assert.equal(await begin(), false);
  assert.deepEqual(here(orbit), { told: [], on: settings, shown: 2, seen: false });
});

test("closed by the person, only what stood there counts as told, and an update brings the page once more with what is new", async () => {
  const { world, orbit } = await open(), begin = async (...settings: string[]) => (await world.finish(orbit.me.call(beginStart, { settings }))).out;
  await world.finish(orbit.me.call(finishStart, { settings: ["ui.language"] }));
  assert.deepEqual(here(orbit).told, []);
  assert.deepEqual(await begin("ui.language"), { show: true, again: false, settings: ["ui.language"] });
  await world.finish(orbit.me.call(finishStart, { settings: ["ui.language", "telemetry.send"] }));
  assert.deepEqual(here(orbit), { told: ["ui.language"], on: [], shown: 0, seen: true });
  assert.equal((await begin("ui.language")).show, false);
  assert.deepEqual(await begin("ui.language", "telemetry.send"), { show: true, again: true, settings: ["telemetry.send"] });
  const agent = orbit.as({ person: "me", agent: { id: "helper" } }, "agent");
  await assert.rejects(world.finish(agent.call(finishStart, { settings: ["telemetry.send"] })), { code: "person-only" });
  await world.finish(orbit.me.call(finishStart, { settings: ["telemetry.send"] }));
  assert.deepEqual(here(orbit).told, ["ui.language", "telemetry.send"]);
  assert.equal((await begin("telemetry.send", "ui.language")).show, false);
});

test("first start never opens a modal when nothing has to be told, and switch-off notice names dependent features", { tags: ["config.first-start"] }, async () => {
  const { world, orbit } = await open();
  const res = await world.finish(orbit.me.call(beginStart, { settings: [] }));
  assert.equal(res.out.show, false);
  const one = { id: "sync", name: { zh: "同步", en: "Sync" }, what: { zh: "", en: "" }, state: "idle" as const, takes: ["git"] };
  const dep = { id: "git", name: { zh: "Git", en: "Git" }, what: { zh: "", en: "" }, state: "idle" as const, takes: [] };
  const [zh, en] = switchOffNotice(one, [dep]);
  assert.ok(zh.includes("同步") && zh.includes("Git"));
  assert.ok(en.includes("Sync") && en.includes("Git"));
});

test("agents may call beginStart and finishStart without asking even when there is nothing new", async () => {
  assert.equal(beginStart.agent, "may");
  assert.equal(finishStart.agent, "may");
  const { world, orbit } = await open("ada"), agent = orbit.as({ person: "ada", agent: { id: "helper" } }, "agent");
  const expect = () => [orbit.me.get(start, "here")!.$.revision];
  const started = await world.finish(agent.call(beginStart, { settings: [] }, { expect: expect() }));
  assert.equal(started.out.show, false);
  await world.finish(agent.call(finishStart, { settings: [] }, { expect: expect() }));
  assert.equal((await world.finish(agent.call(beginStart, { settings: [] }, { expect: expect() }))).out.show, false);
});

test("the first page says where Orbit is found on a computer, a tablet and a phone, and speaks of settings to change only where there are some, also after an update that brings a choice in pictures", async () => {
  const setting = { first: 10, id: "telemetry.send", setting: {} as never, feature: { zh: "界面", en: "UI" } }, choice = { first: 20, id: "ui.look", part: {} as never };
  const said = (again: boolean, form: "computer" | "tablet" | "phone", ...lines: Parameters<typeof introWords>[1]) => [0, 1].map(at => introWords(again, lines, form).map(words => words[at]).join(" "));
  const changeable = (again: boolean, ...lines: Parameters<typeof introWords>[1]) => said(again, "computer", ...lines).map(words => /可以直接修改|can be changed right here/.test(words));
  for (const again of [false, true]) {
    assert.deepEqual([changeable(again, setting), changeable(again, setting, choice)], [[true, true], [true, true]]);
    assert.deepEqual([changeable(again, choice), changeable(again)], [[false, false], [false, false]], "what is only marked in a picture isn't set yet");
    assert.doesNotMatch(said(again, "computer", setting, choice).join(" "), /下划线|underlined/);
  }
  const place = (again: boolean, form: "computer" | "tablet" | "phone") => said(again, form, choice).map(words => [/右下角的 Orbit|^Orbit at the bottom right/, /左侧边栏|left sidebar/, /右下角的菜单|menu at the bottom right/].findIndex(one => one.test(words)));
  assert.deepEqual([place(false, "computer"), place(false, "tablet"), place(false, "phone"), place(true, "phone")], [[0, 0], [1, 1], [2, 2], [-1, -1]]);
});

test("Features orders reachable modules without dropping unranked ones or disabled dependents", () => {
  const one = (id: string, state: ModuleState["state"], needs: readonly string[] = [], more: Partial<ModuleState> = {}): ModuleState => ({ id, name: { zh: id, en: id }, what: { zh: id, en: id }, state, needs, takes: [], ...more });
  const ids = (...all: ModuleState[]) => listed(all).map(({ id }) => id);
  assert.deepEqual(ids(one("anchor", "running", [], { reachable: false }), one("metrics", "idle"), one("ui", "running", [], { fixed: true }), one("task", "running"), one("board", "idle", ["task"])), ["task", "metrics", "ui", "board"]);
  assert.deepEqual(ids(one("task", "running"), one("board", "off", ["task"]), one("model", "failed")), ["task", "board", "model"]);
  assert.deepEqual(ids(one("task", "off"), one("board", "off", ["task"])), ["task", "board"], "a reachable feature remains listed when a prerequisite is off");
});

test("the first page holds the settings that are marked for it, in their order, and none of a module that is off", async () => {
  const { orbit } = await open(), stay = settingsStay(orbit.me, { device: { form: "computer", carrier: null }, pressed: () => undefined, open: async () => {}, note: () => null });
  const all = modules.map(({ of }) => ({ id: of.id, name: of.name!, what: of.name!, state: "idle" as const, takes: [], settings: of.settings as never }));
  assert.deepEqual(firstLines(stay, all, []).map(({ id }) => id), ["telemetry.send"]);
  assert.deepEqual(firstLines(stay, all.map(one => one.id === "telemetry" ? { ...one, state: "off" as const } : one), []).map(({ id }) => id), []);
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
  for (const id of ["board", "inbox", "comment", "diagram", "task", "layout", "model", "alphaino", "obsidian-sync", "agent", "export", "cite", "notify", "search"]) {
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

test("core-98: stay.check adapts document.check { path } -> { reads, why, setting } into findings and skips when no note is open", { tags: ["config.complaints"] }, async () => {
  const received: unknown[] = [];
  const checkOp = operation({
    id: "document.check", feature: "document.scan-scope", does: "read", agent: "may",
    name: { zh: "检查笔记", en: "Check note" }, what: { zh: "检查笔记", en: "Check note" },
    input: shape({ path: text(400) }),
    output: shape({ reads: flag(), why: orNull(one("hidden", "archive", "excluded", "outside")), setting: orNull(text(80)) }),
  });
  const docMod: Module = {
    of: contract({ id: "document", name: { zh: "笔记", en: "Notes" }, what: { zh: "笔记", en: "Notes" }, operations: { check: checkOp } }),
    load: async () => ({ default: implement(
      contract({ id: "document", name: { zh: "笔记", en: "Notes" }, what: { zh: "笔记", en: "Notes" }, operations: { check: checkOp } }),
      () => ({ operations: { check: ({ path }: { readonly path: string }) => {
        received.push(path);
        return path.startsWith("Templates/")
          ? { reads: false, why: "excluded" as const, setting: "document.excluded-folders" }
          : { reads: true, why: null, setting: null };
      } } }),
    ) }),
  };
  const world = new World(7), mac = new Device(world, [docMod], "me");
  await mac.open();
  let openNote: string | null = null;
  const stay = settingsStay(mac.orbit.me, { device: { form: "computer", carrier: null }, pressed: () => undefined, open: async () => {}, note: () => openNote });
  const stop = stay.modules(() => {});
  await world.run();

  assert.deepEqual(await world.finish(stay.check!("document.check")), []);
  assert.deepEqual(received, []);

  openNote = "Templates/Daily.md";
  const excluded = await world.finish(stay.check!("document.check"));
  assert.deepEqual(received, ["Templates/Daily.md"]);
  assert.equal(excluded?.length, 1);
  assert.equal(excluded?.[0]?.fine, false);
  assert.equal(excluded?.[0]?.says.en, "It lies in an excluded folder.");
  assert.deepEqual(excluded?.[0]?.fix?.input, { setting: "document.excluded-folders" });

  openNote = "Projects/Plan.md";
  const readable = await world.finish(stay.check!("document.check"));
  assert.equal(readable?.[0]?.fine, true);
  stop();
  await mac.close();
});

test("settingsStay forwards lock and unlock for maintainers and enforces Setting.locks and role in kernel", { tags: ["config.team-policy"] }, async () => {
  const anyFlag = setting({
    id: "probe.any", feature: "config.unified-settings", agent: "may", type: flag(), normal: true, for: "person", level: "main",
    name: { zh: "任意锁", en: "Any lock" }, what: { zh: "说明", en: "What" },
  });
  const offOnly = setting({
    id: "probe.off-only", feature: "config.unified-settings", agent: "may", type: flag(), normal: true, locks: [false], for: "person", level: "main",
    name: { zh: "仅锁关", en: "Off only" }, what: { zh: "说明", en: "What" },
  });
  const neverLock = setting({
    id: "probe.none", feature: "config.unified-settings", agent: "may", type: flag(), normal: true, locks: [], for: "person", level: "main",
    name: { zh: "不可锁", en: "No lock" }, what: { zh: "说明", en: "What" },
  });
  const deviceOnly = setting({
    id: "probe.device", feature: "config.unified-settings", agent: "may", type: flag(), normal: true, for: "device", level: "main",
    name: { zh: "本机项", en: "Device" }, what: { zh: "说明", en: "What" },
  });
  const probeContract = contract({
    id: "probe", name: { zh: "探测", en: "Probe" }, what: { zh: "探测", en: "Probe" },
    settings: [anyFlag, offOnly, neverLock, deviceOnly],
  });
  const probeMod: Module = { of: probeContract, load: async () => ({ default: implement(probeContract, () => ({})) }) };
  const accessMod = own.find(({ of }) => of.id === "access")!;
  const installed: readonly Module[] = [accessMod, probeMod];
  const world = new World(9);
  const openRole = async (person: string, role: "maintainer" | "member") => {
    const dev = new Device(world, installed, person);
    const orbit = await world.finish(Orbit.open(dev.host(), installed, { ...dev.setup(), workspace: { kind: "team", name: "Team" }, ...(role === "maintainer" ? { environment: { role } } : {}) }));
    const stay = settingsStay(orbit.me, { device: { form: "computer", carrier: null }, pressed: () => undefined, open: async () => {}, note: () => null });
    return { orbit, stay };
  };

  const maintainer = await openRole("lin", "maintainer");
  assert.equal(maintainer.stay.workspace.kind, "team");
  assert.equal(maintainer.stay.workspace.role, "maintainer");
  await world.finish(maintainer.stay.update("probe.any", false, "team", true));
  assert.equal(maintainer.stay.explain(anyFlag as never).locked, true);
  assert.equal(maintainer.stay.explain(anyFlag as never).value, false);
  await world.finish(maintainer.stay.update("probe.any", false, "team", false));
  assert.equal(maintainer.stay.explain(anyFlag as never).locked, false);

  await world.finish(maintainer.stay.update("probe.off-only", false, "team", true));
  assert.equal(maintainer.stay.explain(offOnly as never).locked, true);
  await assert.rejects(() => world.finish(maintainer.stay.update("probe.off-only", true, "team", true)));
  await assert.rejects(() => world.finish(maintainer.stay.update("probe.none", false, "team", true)));
  await assert.rejects(() => world.finish(maintainer.stay.update("probe.device", false, "team", true)));
  await world.finish(maintainer.orbit.close());

  const member = await openRole("ada", "member");
  assert.equal(member.stay.workspace.kind, "team");
  assert.equal(member.stay.workspace.role, "member");
  await assert.rejects(() => world.finish(member.stay.update("probe.any", false, "team", true)));
  await world.finish(member.orbit.close());
});

test("a maintainer suggests, replaces and withdraws a team value for guard.deletion-limit on the real kernel; a member keeps his own and is refused", { tags: ["config.team-policy", "guard.mass-deletion"] }, async () => {
  const installed: readonly Module[] = [own.find(({ of }) => of.id === "access")!, own.find(({ of }) => of.id === "guard")!];
  const world = new World(10), hub = new Hub(world);
  const openRole = async (person: string, role: "maintainer" | "member") => {
    const dev = new Device(world, installed, person);
    const orbit = await world.finish(Orbit.open(dev.host(), installed, { ...dev.setup(), workspace: { kind: "team", name: "Team" }, ...(role === "maintainer" ? { environment: { role } } : {}) }));
    const stay = settingsStay(orbit.me, { device: { form: "computer", carrier: null }, pressed: () => undefined, open: async () => {}, note: () => null });
    return { dev, orbit, stay };
  };
  const maintainer = await openRole("lin", "maintainer"), member = await openRole("ada", "member");
  const meet = async () => {
    for (const one of [maintainer, member]) {
      await world.finish(hub.meet(one.dev, "sync"));
      await world.finish(one.orbit.still());
    }
  };

  await world.finish(maintainer.stay.update(deletionLimit.id, 20, "team"));
  await meet();
  const suggested = maintainer.stay.explain(deletionLimit as never);
  assert.equal(suggested.value, 20);
  assert.equal(suggested.from, "team");
  assert.equal(suggested.locked, false);
  assert.equal(member.stay.explain(deletionLimit as never).value, 20);
  assert.equal(member.stay.explain(deletionLimit as never).from, "team");

  await world.finish(member.stay.update(deletionLimit.id, 5, "person"));
  const stricter = member.stay.explain(deletionLimit as never);
  assert.equal(stricter.value, 5);
  assert.equal(stricter.from, "person");
  assert.equal(stricter.team, 20);
  await assert.rejects(() => world.finish(member.stay.update(deletionLimit.id, 50, "team")), { code: "not-allowed" });

  await world.finish(maintainer.stay.update(deletionLimit.id, 30, "team"));
  await meet();
  assert.equal(member.stay.explain(deletionLimit as never).team, 30);
  assert.equal(member.stay.explain(deletionLimit as never).value, 5);

  await world.finish(maintainer.stay.update(deletionLimit.id, null, "team"));
  await meet();
  const kept = member.stay.explain(deletionLimit as never);
  assert.equal(kept.value, 5);
  assert.equal(kept.from, "person");
  assert.equal(kept.team, undefined);
  assert.equal(maintainer.stay.explain(deletionLimit as never).from, "normal");
  await world.finish(maintainer.orbit.close());
  await world.finish(member.orbit.close());
});
