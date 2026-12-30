import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { assertSteps, countSteps } from "../../kit/count-steps.ts";
import type { ModuleState, Setting, SettingsPartItem, SettingsTab, TabGroup, TabPage, TabRow } from "../../../src/contracts/config.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { PAGES } from "../../../src/modules/config/pages.ts";
import { config as configContract, keepOwnAppearance } from "../../../src/contracts/config.ts";
import { workspacePart } from "../../../src/contracts/identity.ts";
import { care } from "../../../src/contracts/lifecycle.ts";
import { instructions } from "../../../src/contracts/alphaino.ts";
import { gitCarries } from "../../../src/contracts/sync.ts";
import { lookPart } from "../../../src/contracts/ui.ts";
import { drawWhenOpen, drawPartRow, drawSettingRow } from "../../../src/modules/config/rows.ts";
import { search } from "../../../src/modules/config/search.ts";
import { finder } from "../../../src/modules/config/finder.ts";
import { collapseMargin, showInMargin } from "../../../src/contracts/comment.ts";
import { folderSetting, folderTemplates } from "../../../src/contracts/template.ts";
import { renderTabPageInto } from "./harness.ts";
import { firstStart } from "../../../src/modules/config/start.ts";
import { domHost } from "../../ui/dom-host.ts";
import {
  canLockValue,
  canReset,
  equalValue,
  foreignEditWords,
  isChanged,
  lineOf,
  lockWords,
  matchesWhen,
  optionsOf,
  pendingShortValueOf,
  saysKeyOf,
  scopeWords,
  settingKind,
  shortValueOf,
  splitPendingSentence,
  targetScopeOf,
  splitSentence,
  teamSuggestionWords,
  writeSentence,
} from "../../../src/modules/config/sentence.ts";
import { buildTabGroups, connectSettingsTab, foldOf, type Folds } from "../../../src/modules/config/tab.ts";
import { mayBeEmpty, problemOf, rangeOf, readTyped } from "../../../src/modules/config/value.ts";
import { fakeFrame } from "../../ui/fakes.ts";
import { mount, state, type Host } from "../../../src/ui/index.ts";
import { createStandinStay, loadRegisterSettings } from "./standin.ts";

function fakeHost(lang: "zh" | "en" = "zh"): Host {
  return {
    ...fakeFrame(),
    home: {} as any,
    life: {} as any,
    language: state(lang),
    clock: { now: () => 0, after: () => () => {} },
    report: error => { throw error; },
    keep: { read: () => null, write: () => true },
    icon: () => null,
    keys: () => () => {},
    above: () => false,
    front: () => ({ elements: [], presses: "", bars: [] }),
  };
}

const isPage = (row: TabRow | TabPage): row is TabPage => "groups" in row;

test("Maintenance groups archive review and deleted-note recovery under the lifecycle heading without needing telemetry", () => {
  const { id, at, name } = care;
  const parts: SettingsPartItem[] = [{
    id, module: "lifecycle", data: { id, at, name, order: 1 }, code: undefined, async load() { throw Error("not opened"); },
  }];
  const { stay } = createStandinStay({ workspace: { kind: "solo" }, modules: [], parts });
  for (const language of ["en", "zh"] as const) {
    const groups = buildTabGroups({ host: fakeHost(language), stay, modules: [], parts });
    const page = groups.flatMap(group => group.rows).find(row => row.id === "maintenance");
    assert.ok(page && isPage(page), "Maintenance must open even when only lifecycle contributes controls");
    const matches = page.groups.filter(group => group.rows.some(row => row.id === "part:" + id));
    assert.deepEqual(matches.map(group => group.heading), [name[language]]);
  }
});

test("system.diagnostics-log keeps the device log in Advanced even without telemetry, and health on Maintenance", () => {
  const parts: SettingsPartItem[] = ["system.state", "system.log"].map(id => ({
    id, module: "system", data: { id, at: id === "system.state" ? "maintenance" : "maintenance/tools", order: 1 }, code: undefined, async load() { throw Error("not opened"); },
  }));
  const { stay } = createStandinStay({ workspace: { kind: "solo" }, modules: [], parts });
  const groups = buildTabGroups({ host: fakeHost(), stay, modules: [], parts });
  const page = groups.flatMap(g => g.rows).find(row => row.id === "maintenance");
  assert.ok(page && isPage(page));
  const rows = page.groups.flatMap(g => g.rows);
  assert.ok(rows.some(row => row.id === "part:system.state"));
  const advanced = page.groups.find(group => group.look === "advanced");
  assert.ok(advanced && advanced.rows.some(row => row.id === "maintenance.advanced"));
  assert.ok(page.groups.findIndex(group => group.rows.some(row => row.id === "part:system.log")) > page.groups.indexOf(advanced), "the device log stands behind the fold, in a group of its own");
});

test("the sync page can introduce protection without a sync module", { tags: ["guard.private-folder", "guard.mass-deletion"] }, () => {
  const sync = PAGES.find(page => page.id === "sync")!;
  for (const id of ["guard.private-folder", "guard.deletion-limit"]) {
    const intro = lineOf(sync.what, [id]);
    assert.match(intro.zh, /私有/);
    assert.match(intro.en, /private/);
  }
});

test("sentence formatting handles every placeholder, plural, list length, and value type", () => {
  assert.equal(writeSentence("Every {<n|minute|minutes>} with <mod>+Enter.", 1, "⌘"), "Every {1 minute} with ⌘+Enter.");
  assert.equal(writeSentence("Every {<n|minute|minutes>} with <mod>+Enter.", 5, "Ctrl"), "Every {5 minutes} with Ctrl+Enter.");
  assert.equal(writeSentence("Skip {<first> and <more|other|others>}.", ["Templates", "Attachments"]), "Skip {Templates and 1 other}.");
  assert.equal(writeSentence("Skip {<first> and <more|other|others>}.", ["Templates", "Attachments", "Tools"]), "Skip {Templates and 2 others}.");

  const [lang, width, folders, fetchOnline] = loadRegisterSettings([
    "ui.language",
    "layout.text-width-default",
    "document.excluded-folders",
    "card.fetch-online",
  ]);

  assert.equal(saysKeyOf(lang!, "en"), "en");
  assert.equal(saysKeyOf(fetchOnline!, true), "on");
  assert.equal(saysKeyOf(fetchOnline!, false), "off");
  assert.equal(saysKeyOf(folders!, []), "none");
  assert.equal(saysKeyOf(folders!, ["Templates"]), "one");
  assert.equal(saysKeyOf(folders!, ["Templates", "Tools"]), "some");

  const splitLang = splitSentence(lang!, "zh-CN");
  assert.equal(splitLang.template[0], "Orbit 的界面使用{word}，笔记内容不会被翻译。");
  assert.deepEqual(splitLang.word, ["简体中文", "Simplified Chinese"]);

  const splitWidth = splitSentence(width!, 820);
  assert.equal(splitWidth.word[1], "820 px");

  assert.deepEqual(shortValueOf(lang!, "obsidian"), ["与 Obsidian 相同", "Same as Obsidian"]);
  assert.deepEqual(shortValueOf(fetchOnline!, true), ["开", "On"]);
  assert.deepEqual(shortValueOf(fetchOnline!, false), ["关", "Off"]);
  assert.equal(optionsOf(lang!).find(o => o.id === "obsidian")?.isDefault, true);
  assert.equal(optionsOf(fetchOnline!).length, 2);

  assert.deepEqual(scopeWords(width!, { kind: "solo" }), ["只在这台设备上", "On this device only"]);
  assert.deepEqual(scopeWords(lang!, { kind: "solo" }), ["在你的所有设备上", "On all your devices"]);
  assert.equal(equalValue(["a", "b"], ["a", "b"]), true);
  assert.equal(equalValue(["a"], ["a", "b"]), false);

  const locked = lockWords({
    value: "git",
    from: "team",
    locked: true,
    wrote: { act: "a1", at: Date.UTC(2026, 11, 3), by: { kind: "person", id: "linche", name: "林澈" }, device: "d1" },
  });
  assert.ok(locked?.[0].includes("林澈") && locked?.[0].includes("12月3日"));
  assert.ok(locked?.[1].includes("3 Dec"));

  const suggested = teamSuggestionWords(lang!, { value: "en", from: "person", locked: false, wrote: null, team: "zh-CN" });
  assert.deepEqual(suggested, ["团队建议：简体中文", "The team suggests: Simplified Chinese"]);
  assert.equal(isChanged(lang!, { value: "en", from: "person", locked: false, wrote: null }), true);
  assert.equal(isChanged(lang!, { value: "en", from: "team", locked: true, wrote: null }), false);
  assert.equal(isChanged(lang!, { value: "en", from: "team", locked: false, wrote: null }), false);
  assert.equal(canReset(lang!, { value: "en", from: "team", locked: false, wrote: null }), false);
  assert.equal(isChanged(lang!, { value: "obsidian", from: "person", locked: false, wrote: null, team: "en" }), true);
  assert.equal(canReset(lang!, { value: "obsidian", from: "person", locked: false, wrote: null, team: "en" }), true);
  assert.equal(canReset(lang!, { value: "obsidian", from: "normal", locked: false, wrote: null }), false);

  const [syncMethod] = loadRegisterSettings(["sync.method"]);
  assert.deepEqual(optionsOf(syncMethod!, { workspace: { kind: "solo" }, form: "computer" }).map(o => o.id), ["obsidian-sync", "git", "both", "none"]);
  assert.deepEqual(optionsOf(syncMethod!, { workspace: { kind: "solo" }, form: "phone" }).map(o => o.id), ["obsidian-sync", "none"]);

  const pendingSync = splitPendingSentence(syncMethod!, "git", "obsidian-sync");
  assert.equal(pendingSync.plain.zh, "当前为 Obsidian Sync，重新启动后这台设备用 Git 同步。");
  assert.equal(pendingSync.plain.en, "Currently Obsidian Sync; after restarting, this device syncs with Git.");

  const [teamRule] = loadRegisterSettings(["access.enforce-rules"]);
  const memberTarget = targetScopeOf(teamRule!, { kind: "team", name: "Coastal birds", role: "member" });
  assert.equal(memberTarget.scope, "team");
  assert.equal(memberTarget.writable, false);
  assert.ok(memberTarget.readOnlyReason);
  const maintTarget = targetScopeOf(teamRule!, { kind: "team", name: "Coastal birds", role: "maintainer" });
  assert.equal(maintTarget.scope, "team");
  assert.equal(maintTarget.writable, true);
  assert.deepEqual(pendingShortValueOf(syncMethod!, "git"), ["Git（重启后生效）", "Git (after restart)"]);

  assert.equal(keepOwnAppearance.replaces[0].read({ theme: "Blue Topaz" }), true);
  assert.equal(keepOwnAppearance.replaces[0].read({ enabledCssSnippets: ["mine"] }), true);
  assert.equal(keepOwnAppearance.replaces[0].read(true), true);
  assert.equal(keepOwnAppearance.replaces[0].read("true"), true);
  assert.equal(keepOwnAppearance.replaces[0].read({}), false);
  assert.equal(keepOwnAppearance.replaces[0].read({ theme: null, enabledCssSnippets: [] }), false);
  assert.equal(keepOwnAppearance.replaces[0].read(null), false);
  assert.equal(keepOwnAppearance.replaces[0].read(false), false);
});

test("only pages whose modules are installed appear, and team-only pages stay hidden alone", { tags: ["runtime.solo-workspace-mode"] }, () => {
  const settings = loadRegisterSettings([
    "ui.language",
    "layout.text-width-default",
    "config.keep-own-appearance",
    "layout.status-bar-entries",
    "comment.show-in-margin",
    "comment.collapse-margin",
    "card.paste-as-card",
    "card.fetch-online",
    "card.show-in",
    "card.density",
    "alphaino.answer-length",
    "access.enforce-rules",
  ]);
  const byMod = (mod: string) => settings.filter(s => s.id.startsWith(`${mod}.`));
  const installed: ModuleState[] = [
    { id: "ui", name: { zh: "界面", en: "UI" }, what: { zh: "界面", en: "UI" }, state: "running", takes: [], settings: byMod("ui") },
    { id: "layout", name: { zh: "布局", en: "Layout" }, what: { zh: "布局", en: "Layout" }, state: "running", takes: [], settings: byMod("layout") },
    { id: "config", name: { zh: "设置", en: "Settings" }, what: { zh: "设置", en: "Settings" }, state: "running", takes: [], settings: byMod("config") },
    { id: "comment", name: { zh: "评论", en: "Comments" }, what: { zh: "评论", en: "Comments" }, state: "running", takes: [], settings: byMod("comment") },
    { id: "card", name: { zh: "卡片", en: "Cards" }, what: { zh: "卡片", en: "Cards" }, state: "running", takes: [], settings: byMod("card") },
    { id: "alphaino", name: { zh: "AlphainO", en: "AlphainO" }, what: { zh: "Agent", en: "Agent" }, state: "running", takes: [], settings: byMod("alphaino") },
    { id: "access", name: { zh: "权限", en: "Access" }, what: { zh: "权限", en: "Access" }, state: "running", takes: [], settings: byMod("access") },
  ];

  const solo = createStandinStay({ workspace: { kind: "solo" }, modules: installed });
  const soloGroups = buildTabGroups({ host: fakeHost("zh"), stay: solo.stay, modules: installed });
  assert.deepEqual(soloGroups.map(g => g.id), ["orbit.pages.everyday", "orbit.pages.notes", "orbit.pages.agent"]);
  assert.equal(soloGroups.find(g => g.id === "orbit.pages.agent")?.heading, "模型与自动化");
  const soloPages = soloGroups.flatMap(g => g.rows).filter(isPage);
  assert.deepEqual(soloPages.map(p => p.id), ["general", "features", "writing", "agents"]);

  const generalSolo = soloPages.find(p => p.id === "general")!;
  assert.equal(generalSolo.groups.some(group => group.id === "general.intro"), false);
  assert.ok(generalSolo.groups.some(g => g.id === "general.head"));
  assert.ok(generalSolo.groups.some(g => g.id === "general.fold" && g.look === "advanced"));
  assert.equal(generalSolo.groups.some(g => g.id === "general.advanced-entry"), false);

  const writingSolo = soloPages.find(p => p.id === "writing")!;
  const writingFold = writingSolo.groups.find(g => g.id === "writing.fold");
  assert.ok(writingFold && writingFold.look === "advanced");
  assert.equal(writingFold.rows[0]?.id, "writing.advanced");
  assert.ok(writingSolo.groups.find(g => g.id === "writing/comments")?.rows.some(r => r.id === "comment.collapse-margin"), "the row of an advanced group stands behind the fold, in its own group");

  const team = createStandinStay({ workspace: { kind: "team", name: "Coastal birds", role: "maintainer" }, modules: installed });
  const teamGroups = buildTabGroups({ host: fakeHost("en"), stay: team.stay, modules: installed });
  assert.deepEqual(teamGroups.map(g => g.id), ["orbit.pages.everyday", "orbit.pages.notes", "orbit.pages.together", "orbit.pages.agent"]);
  assert.equal(teamGroups.find(g => g.id === "orbit.pages.agent")?.heading, "Models and automation");
  const teamPages = teamGroups.flatMap(g => g.rows).filter(isPage);
  assert.deepEqual(teamPages.map(p => p.id), ["general", "features", "writing", "team", "agents"]);
  const generalTeam = teamPages.find(p => p.id === "general")!;
  assert.ok(generalTeam.groups.some(g => g.id === "general.fold" && g.look === "advanced"));
  assert.equal(matchesWhen({ workspace: "team" }, { workspace: { kind: "solo" }, form: "computer" }), false);

  const [archiveFolder] = loadRegisterSettings(["lifecycle.archive-folder"]);
  const onlyAdv: ModuleState[] = [{ id: "lifecycle", name: { zh: "归档", en: "Archive" }, what: { zh: "归档", en: "Archive" }, state: "running", takes: [], settings: [archiveFolder!] }];
  const advStandin = createStandinStay({ workspace: { kind: "solo" }, modules: onlyAdv });
  const filesPage = buildTabGroups({ host: fakeHost("zh"), stay: advStandin.stay, modules: onlyAdv }).flatMap(g => g.rows).filter(isPage).find(p => p.id === "files")!;
  assert.equal(filesPage.groups.some(g => g.id === "files.fold"), false, "a page with no main groups promotes its advanced groups directly");
  assert.ok(filesPage.groups.some(g => g.id === "files/folders"));
});

test("Section 10 cost budgets: building definitions does 0 reads, 0 part loads, and closing leaves 0 listeners", async t => {
  const all = loadRegisterSettings();
  const byMod = new Map<string, typeof all[number][]>();
  for (const s of all) {
    const mod = s.id.split(".")[0]!;
    const list = byMod.get(mod) ?? [];
    list.push(s);
    byMod.set(mod, list);
  }
  const modules: ModuleState[] = [...byMod.entries()].map(([id, list]) => ({
    id,
    name: { zh: id, en: id },
    what: { zh: id, en: id },
    state: "running",
    takes: [],
    settings: list,
  }));
  let partLoads = 0;
  const parts: SettingsPartItem[] = [{
    id: "sync.state",
    module: "sync",
    data: { id: "sync.state", at: "sync/method", order: 20, warns: () => true },
    code: undefined,
    async load() {
      partLoads += 1;
      return () => () => {};
    },
  }];

  const standin = createStandinStay({
    workspace: { kind: "team", name: "Coastal birds", role: "maintainer" },
    modules,
    parts,
  });

  const steps = countSteps();
  const builtPages: string[] = [];
  const folds: Folds = new Map();
  const groups = buildTabGroups({
    host: fakeHost("zh"),
    stay: standin.stay,
    modules,
    parts,
    folds,
    onPageBuilt: id => { builtPages.push(id); },
  });
  assertSteps(t, steps() / modules.length, 2_000, "building the definitions, for each module");

  assert.deepEqual(groups.map(g => g.id), ["orbit.pages.everyday", "orbit.pages.notes", "orbit.pages.together", "orbit.pages.agent", "orbit.pages.system"]);
  assert.deepEqual(builtPages, [], "building the page list must materialize 0 pages");
  assert.equal(standin.stats.settingReads, 0, "building definitions must do 0 setting reads");
  assert.equal(standin.stats.explainReads, 0, "building definitions must do 0 explain reads");
  assert.equal(partLoads, 0, "building definitions must load 0 parts");

  const allPages = groups.flatMap(g => g.rows).filter(isPage);
  const writing = allPages.find(p => p.id === "writing")!;
  const writingGroups = writing.groups;
  assert.deepEqual(builtPages, ["writing"], "opening one page materializes only that page");
  assert.equal(writing.groups, writingGroups, "repeated reads reuse the memoized page groups");
  assert.deepEqual(builtPages, ["writing"]);
  assert.equal(standin.stats.settingReads, 0, "opening a page does 0 eager setting reads");
  assert.equal(standin.stats.explainReads, 0, "opening a page does 0 eager explain reads");

  const behind = writingGroups.slice(writingGroups.findIndex(g => g.id === "writing.fold") + 1);
  const foldedRow = behind.flatMap(g => g.rows).find((r): r is TabRow => !isPage(r))!;
  const stopFolded = foldedRow.draw({});
  assert.equal(standin.stats.explainReads, 0, "folded rows do not mount while the fold is closed");
  stopFolded();

  const open = state(false);
  let innerMounts = 0;
  let innerStops = 0;
  const wrapped = drawWhenOpen(open, () => { innerMounts += 1; return () => { innerStops += 1; }; });
  const stopWrapped = wrapped({});
  assert.equal(innerMounts, 0, "drawWhenOpen mounts 0 rows while closed");
  open.value = true;
  assert.equal(innerMounts, 1, "drawWhenOpen mounts once when opened");
  open.value = false;
  open.value = true;
  assert.equal(innerMounts, 1, "drawWhenOpen does not remount after opening");
  stopWrapped();
  assert.equal(innerStops, 1, "cleanup tears down the mounted inner row");

  let filled = 0;
  const tab: SettingsTab = {
    device: { form: "computer", carrier: null },
    fill() { filled += 1; },
    refresh() {},
    settle() {},
    close() {},
    async open() {},
  };
  const stop = connectSettingsTab({ host: fakeHost("zh"), stay: standin.stay, tab });
  assert.ok(filled >= 1);
  assert.equal(standin.stats.activeModuleListeners, 1);
  assert.equal(standin.stats.activePartListeners, 1);
  stop();
  assert.equal(standin.stats.activeModuleListeners, 0);
  assert.equal(standin.stats.activePartListeners, 0);
  assert.equal(standin.stats.activeSettingListeners, 0);
});

function writingPage(env: ReturnType<typeof domHost>, stay: ReturnType<typeof createStandinStay>["stay"], setting: Setting, main: Setting) {
  const modules: ModuleState[] = [{ id: setting.id.split(".")[0]!, name: setting.name, what: setting.what, state: "running", takes: [], settings: [main, setting] }];
  const writing = buildTabGroups({ host: env.host, stay, modules }).flatMap(group => group.rows).filter(isPage).find(page => page.id === "writing");
  assert.ok(writing, `${setting.id} belongs on Writing and export`);
  const find = finder({ env: { workspace: stay.workspace, form: stay.form }, modules, pages: new Set([writing.id]), commands: [] });
  for (const words of [setting.name.en, setting.name.zh]) {
    assert.ok(find(words).hits.some(hit => hit.kind === "setting" && hit.of.id === setting.id), words);
  }
  const box = env.dom.document.body;
  const stop = renderTabPageInto(box, writing);
  box.querySelector<HTMLButtonElement>(".orbit-setting-fold")!.click();
  env.flushFrames();
  return stop;
}

function folderForm(env: ReturnType<typeof domHost>) {
  const box = env.dom.document.body, id = folderTemplates.id;
  const row = () => box.querySelector<HTMLElement>(`[data-row-id="${id}"]`)!;
  const field = (index: number) => row().querySelectorAll<HTMLInputElement>("input")[index]!;
  const enter = (index: number, value: string) => {
    const input = field(index);
    input.focus();
    input.value = value;
    input.dispatchEvent(new env.win.Event("input", { bubbles: true }));
  };
  const settle = async () => { await new Promise<void>(done => setImmediate(done)); env.flushFrames(); };
  const press = async (label: string) => {
    await settle();
    const action = [...row().querySelectorAll("button")].find(button => button.textContent === label);
    assert.ok(action, label);
    action.click();
    await settle();
  };
  return { row, field, enter, press, settle };
}

test("Writing submits the pair with Enter and cancels an edit with Escape without catching composition", async t => {
  const env = domHost(), stand = createStandinStay({ workspace: { kind: "team", role: "maintainer", name: "Harbour" } });
  const stop = writingPage(env, stand.stay, folderTemplates, folderSetting);
  t.after(() => { stop(); env.dispose(); });
  const { enter, field, press, settle } = folderForm(env);
  const key = (key: string, isComposing = false) => {
    const event = new env.win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing });
    field(1).dispatchEvent(event);
    return event.defaultPrevented;
  };
  enter(0, "Daily"); enter(1, "Templates/Day.md");
  assert.equal(key("Enter", true), false);
  assert.equal(key("Enter"), true);
  await settle();
  assert.deepEqual(stand.stay.setting(folderTemplates), { Daily: "Templates/Day.md" });
  await press("Edit Daily");
  enter(1, "Draft.md");
  assert.equal(key("Escape"), true);
  await settle();
  assert.deepEqual([field(0).value, field(1).value], ["", ""]);
  assert.equal(key("Escape"), false);
  assert.equal(stand.stats.updateCalls.length, 1);
});

test("Writing compares existing folder paths with the same normalization used when adding a pair", async t => {
  const env = domHost(), stand = createStandinStay({ initial: { [folderTemplates.id]: { "Work//Daily": "One.md" } } });
  const stop = writingPage(env, stand.stay, folderTemplates, folderSetting);
  t.after(() => { stop(); env.dispose(); });
  const { enter, press, row } = folderForm(env);
  enter(0, "Work/Daily"); enter(1, "Two.md");
  await press("Add");
  assert.match(row().textContent ?? "", /already has a template/);
  assert.equal(stand.stats.updateCalls.length, 0);
});

test("Writing pairs folders with templates, preserves refused edits and reopens the saved pairs", { tags: ["template.for-folder", "config.search"] }, async t => {
  const env = domHost();
  t.after(() => env.dispose());
  const { id } = folderTemplates;
  const workspace = { kind: "team", role: "maintainer", name: "Harbour" } as const;
  let refuseRemoval = false;
  const stand = createStandinStay({ workspace, refuse: (_, value) => refuseRemoval || JSON.stringify(value).includes("Refused")
    ? Object.assign(new Error("refused"), { says: { zh: "无法保存。", en: "Save refused." } }) : null });
  let stop = writingPage(env, stand.stay, folderTemplates, folderSetting);
  const { row, field, enter, press, settle } = folderForm(env);
  await settle();
  assert.equal(row().querySelectorAll("input").length, 2);
  for (const [folder, template] of [["Daily", "Templates/Day.md"], ["会议", "Templates/Meeting.md"]] as const) {
    enter(0, folder); enter(1, template);
    await press("Add");
    assert.ok(env.dom.document.activeElement === field(0));
  }
  assert.deepEqual(stand.stay.setting(folderTemplates), { Daily: "Templates/Day.md", 会议: "Templates/Meeting.md" });
  enter(0, "/Daily/"); enter(1, "Templates/Other.md");
  await press("Add");
  assert.match(row().textContent ?? "", /already has a template/);
  assert.equal(stand.stats.updateCalls.length, 2);
  await press("Cancel");
  await press("Edit Daily");
  enter(1, "Refused");
  await press("Save");
  assert.match(row().textContent ?? "", /Save refused/);
  enter(1, "");
  await press("Save");
  assert.match(field(1).closest(".orbit-plain-field")?.textContent ?? "", /vault root/i);
  assert.doesNotMatch(row().textContent ?? "", /Save refused/);
  enter(1, "Refused");
  await press("Save");
  stop();
  stop = writingPage(env, stand.stay, folderTemplates, folderSetting);
  await settle();
  assert.equal(field(0).value, "Daily");
  assert.equal(field(1).value, "Refused");
  enter(1, "Templates/Plan.md");
  await press("Save");
  assert.deepEqual(stand.stay.setting(folderTemplates), { Daily: "Templates/Plan.md", 会议: "Templates/Meeting.md" });
  refuseRemoval = true;
  await press("Remove 会议");
  assert.doesNotMatch(row().textContent ?? "", /Save refused/);
  assert.equal(stand.stay.setting(folderTemplates)["会议"], "Templates/Meeting.md");
  refuseRemoval = false;
  await press("Remove 会议");
  assert.ok(env.dom.document.activeElement === field(0));
  assert.deepEqual(stand.stay.setting(folderTemplates), { Daily: "Templates/Plan.md" });
  assert.ok(stand.stats.updateCalls.every(call => call.scope === "team"));
  stop();
  const teamSuggested = { [id]: stand.stay.setting(folderTemplates) };
  const again = createStandinStay({ workspace, teamSuggested });
  stop = writingPage(env, again.stay, folderTemplates, folderSetting);
  await settle();
  assert.match(row().textContent ?? "", /Templates\/Plan\.md/);
  assert.doesNotMatch(row().textContent ?? "", /\[object Object\]|\{\}|会议/);
  await press("Back to “no folders”");
  assert.deepEqual(again.stay.setting(folderTemplates), {});
  assert.equal(again.stats.updateCalls.at(-1)?.value, null);
  stop();
  const member = createStandinStay({ teamSuggested, workspace: { ...workspace, role: "member" } });
  stop = writingPage(env, member.stay, folderTemplates, folderSetting);
  await settle();
  assert.match(row().textContent ?? "", /Templates\/Plan\.md/);
  assert.equal(row().querySelectorAll("button, input").length, 0);
  stop();
});

test("Writing finds automatic margin folding and reopens the switch set on this device", { tags: ["comment.margin", "config.search"] }, async t => {
  const env = domHost();
  t.after(() => env.dispose());
  const stand = createStandinStay();
  const toggle = () => env.dom.document.querySelector<HTMLButtonElement>(`[data-row-id="${collapseMargin.id}"] [role="switch"]`)!;
  const stop = writingPage(env, stand.stay, collapseMargin, showInMargin);
  assert.equal(toggle().getAttribute("aria-checked"), "true");
  toggle().click();
  await new Promise<void>(done => setImmediate(done));
  env.flushFrames();
  assert.deepEqual(stand.stats.updateCalls, [{ id: collapseMargin.id, value: false, scope: "device" }]);
  assert.equal(stand.stay.setting(showInMargin), true);
  stop();
  const again = createStandinStay({ initial: stand.values() });
  const close = writingPage(env, again.stay, collapseMargin, showInMargin);
  assert.equal(toggle().getAttribute("aria-checked"), "false");
  close();
});

test("changed settings survive a simulated restart through persistent storage", { tags: ["config.unified-settings"] }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-config-persist-"));
  const file = path.join(dir, "settings.json");
  try {
    const [lang] = loadRegisterSettings(["ui.language"]);
    const first = createStandinStay({ persistFile: file });
    assert.equal(first.stay.setting(lang!), "obsidian");
    await first.stay.update("ui.language", "en", "person");
    assert.equal(first.stay.setting(lang!), "en");

    const second = createStandinStay({ persistFile: file });
    assert.equal(second.stay.setting(lang!), "en");
    assert.equal(second.stay.explain(lang!).from, "person");

    await second.stay.update("ui.language", null, "person");
    const third = createStandinStay({ persistFile: file });
    assert.equal(third.stay.setting(lang!), "obsidian");
    assert.equal(third.stay.explain(lang!).from, "normal");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("every text, number and list of the register says why it can't be saved, and what can be stored has a sentence", () => {
  const settings = loadRegisterSettings();
  for (const setting of settings.filter(one => settingKind(one) === "text" || settingKind(one) === "whole")) {
    const says = (setting.says ?? {}) as Record<string, unknown>;
    for (const blank of ["", "  "]) {
      const problem = problemOf(setting, blank);
      assert.equal(problem === undefined, settingKind(setting) === "text" && Boolean(says.none), `${setting.id} emptied`);
      assert.equal(problem === undefined, mayBeEmpty(setting));
      if (!problem) assert.equal(readTyped(setting, blank), "");
    }
    if (settingKind(setting) === "whole") {
      const { min, max } = rangeOf(setting);
      for (const good of [min, max, setting.normal]) assert.equal(problemOf(setting, String(good)), undefined, `${setting.id} ${good}`);
      for (const bad of [min - 1, max + 1, min + 0.5, "x"]) assert.ok(problemOf(setting, String(bad))?.every(Boolean), `${setting.id} ${bad}`);
    } else {
      const { max } = setting.type as unknown as { max: number };
      assert.equal(problemOf(setting, "x".repeat(max)), undefined);
      assert.ok(problemOf(setting, "x".repeat(max + 1))?.every(said => said.includes(String(max))), setting.id);
    }
  }
});

test("a feature whose module gives no explanation draws its row and switch without empty words", () => {
  const env = domHost();
  try {
    const bare: ModuleState = { id: "bare", name: { zh: "简洁功能", en: "Bare feature" }, state: "idle", takes: [] };
    const explained: ModuleState = { id: "explained", name: { zh: "有说明", en: "Explained" }, what: { zh: "有说明的功能。", en: "A feature with an explanation." }, state: "idle", takes: [] };
    const all = [bare, explained], { stay } = createStandinStay({ workspace: { kind: "solo" }, modules: all });
    const groups = buildTabGroups({ host: env.host, stay, modules: all, parts: [] });
    const page = groups.flatMap(group => group.rows).find(row => row.id === "features");
    assert.ok(page && isPage(page));
    const draws = new Map(page.groups.flatMap(group => group.rows).filter((row): row is TabRow => !isPage(row)).map(row => [row.id, row.draw]));
    const container = env.dom.document.createElement("div");
    env.dom.document.body.appendChild(container);
    const stops: (() => void)[] = [];
    for (const id of ["feature:bare", "feature:explained"]) {
      const draw = draws.get(id);
      assert.ok(draw, id + " has a row");
      stops.push(draw!(container));
      env.flushFrames();
    }
    assert.deepEqual([...container.querySelectorAll(".orbit-setting-row-name")].map(one => one.textContent), ["Bare feature", "Explained"]);
    assert.deepEqual([...container.querySelectorAll(".orbit-setting-row-what")].map(one => one.textContent), ["A feature with an explanation."]);
    assert.equal(container.querySelectorAll("[role=switch]").length, 2);
    for (const stop of stops) stop();
    assert.deepEqual(env.errors, []);
  } finally {
    env.dispose();
  }
});

test("any stored value of any setting shows a word that can be pressed", () => {
  for (const setting of loadRegisterSettings()) {
    for (const value of [setting.normal, "", "  ", 0, 1.5, true, false, null, [], ["x"], ["x", "y"], "from-an-old-version", { of: "another device" }]) {
      const { template, word, plain } = splitSentence(setting, value);
      for (const at of [0, 1] as const) {
        assert.ok(word[at].trim(), `${setting.id} = ${JSON.stringify(value)} has no word`);
        assert.equal(template[at].split("{word}").length, 2, `${setting.id} = ${JSON.stringify(value)}: ${template[at]}`);
      }
      assert.ok(plain.zh.trim() && plain.en.trim());
    }
  }
});

test("a row that is still the same keeps what draws it when modules come and go", () => {
  const settings = loadRegisterSettings(["git.branch", "git.program", "sync.method"]);
  const modulesOf = (ids: readonly string[]): ModuleState[] => [{ id: "sync", name: { zh: "同步", en: "Sync" }, what: { zh: "", en: "" }, state: "running", takes: [], settings: settings.filter(one => ids.includes(one.id)) }];
  let tell: (all: readonly ModuleState[]) => void = () => {};
  const { stay } = createStandinStay({ carrier: "git", modules: modulesOf(["git.branch", "git.program", "sync.method"]) }), filled: (readonly TabGroup[])[] = [];
  const watched = { ...stay, modules: (show: typeof tell) => { tell = show; show(modulesOf(["git.branch", "git.program", "sync.method"])); return () => {}; } };
  const stop = connectSettingsTab({ host: fakeHost(), stay: watched, tab: { device: { form: "computer", carrier: "git" }, fill: groups => { filled.push(groups); }, refresh() {}, settle() {}, close() {}, async open() {} } });
  const draws = () => {
    const found = new Map<string, TabRow["draw"]>(), walk = (groups: readonly TabGroup[]) => { for (const { rows } of groups) for (const row of rows) if (isPage(row)) walk(row.groups); else found.set(row.id, row.draw); };
    walk(filled.at(-1)!);
    return found;
  };
  const first = draws();
  tell(modulesOf(["git.branch", "sync.method"]));
  const second = draws();
  assert.equal(second.has("git.program"), false);
  for (const [id, draw] of second) if (first.has(id)) assert.ok(draw === first.get(id), `${id} is drawn anew`);
  tell(modulesOf(["git.branch", "git.program", "sync.method"]));
  assert.ok(draws().get("git.program") !== first.get("git.program"));
  stop();
});

test("the home page and Advanced describe the visible settings with noun phrases", { tags: ["config.unified-settings"] }, () => {
  const topics = (page: string, ids: string[], advanced = false) => {
    const of = PAGES.find(one => one.id === page)!;
    return lineOf(advanced ? of.advanced ?? [] : of.what, ids);
  };
  assert.deepEqual(topics("sync", ["sync.method"]), { zh: "设备间的同步方式。", en: "Device sync methods." });
  assert.deepEqual(topics("files", ["split.layout"]), { zh: "文件列表的样式。", en: "File list layout." });
  assert.deepEqual(topics("files", ["split.layout", "lifecycle.attachment-lists", "property.team-scheme"]), {
    zh: "文件列表的样式、附件清单和笔记属性。", en: "File list layout, attachment lists and note properties.",
  });
  assert.deepEqual(topics("files", ["split.hidden-extensions"], true), { zh: "隐藏的文件。", en: "Hidden files." });
  assert.deepEqual(topics("github", ["forge.auth-source"], true), { zh: "连接方式与服务器地址。", en: "Connection method and server address." });
  assert.deepEqual(topics("notify", ["notify.system-banners"]), { zh: "通知的事项与方式。", en: "Notification events and delivery methods." });
  for (const page of PAGES) for (const topic of [...page.what, ...page.advanced ?? []]) {
    assert.doesNotMatch(topic.zh, /怎样|哪些|什么|是否|多少|几个|哪里|多久|给谁用|我是谁/);
    assert.doesNotMatch(topic.en, /^(how|what|when|where|whether|which|who|whom)\b/i);
  }
});

test("the line below the name of a page speaks only of what stands on it", () => {
  const settings = loadRegisterSettings(), ids = settings.map(({ id }) => id), writing = PAGES.find(({ id }) => id === "writing")!;
  assert.deepEqual(lineOf(writing.what, ["comment.show-in-margin", "export.pdf-custom-css"]), { zh: "评论和导出。", en: "Comments and export." });
  assert.deepEqual(lineOf(writing.what, ids), { zh: "评论、链接卡片、文献引用、示意图、导出、笔记检查和模板。", en: "Comments, link cards, citations, diagrams, export, note checks and templates." });
  assert.equal(lineOf([{ zh: "评论", en: "comments" }, { zh: "Agent 做什么", en: "what agents do" }], []).zh, "评论和 Agent 做什么。");
  assert.deepEqual(lineOf(writing.what, ["card.show-in"]), { zh: "链接卡片。", en: "Link cards." });
});

test("lockWords formats the lock date in local time rather than UTC (ui-42)", () => {
  const localMorning = new Date(2026, 11, 29, 0, 30, 0).getTime();
  const words = lockWords({
    value: true,
    from: "team",
    locked: true,
    wrote: { act: "a1", at: localMorning, by: { kind: "person", id: "u1", name: "Ada" }, device: "d1" },
  });
  assert.ok(words);
  assert.match(words[0], /12月29日/);
  assert.match(words[1], /29 Dec/);
});

test("foreignEditWords distinguishes changes by the same person elsewhere from another person (ui-44)", () => {
  const setting = loadRegisterSettings().find(s => s.id === "ui.language")!;
  const samePerson = foreignEditWords(setting, {
    value: "en",
    from: "person",
    locked: false,
    wrote: { act: "a2", at: Date.now(), by: { kind: "person", id: "me-1", name: "Lin" }, device: "other-mac" },
  }, "⌘", "me-1");
  assert.match(samePerson[0], /^你在别处刚改成了：/);
  assert.match(samePerson[1], /^You just changed this elsewhere to: /);
  assert.doesNotMatch(samePerson[0], /Lin/);
  const otherPerson = foreignEditWords(setting, {
    value: "en",
    from: "team",
    locked: false,
    wrote: { act: "a3", at: Date.now(), by: { kind: "person", id: "other-2", name: "Ada" }, device: "other-mac" },
  }, "⌘", "me-1");
  assert.match(otherPerson[0], /^Ada刚改成了：/);
  assert.match(otherPerson[1], /^Ada just changed this to: /);
});

test("disconnect while Maintenance starts is quiet; a real loading fault still reaches the host", { tags: ["system.health-indicator"] }, async () => {
  for (const leave of [true, false]) {
    const fault = leave ? new Refusal("off", "the callback is over") : new Error("missing handler");
    const seen: unknown[] = [];
    const pending = Promise.withResolvers<NonNullable<SettingsPartItem["code"]>>();
    const part: SettingsPartItem = {
      id: "system.state", module: "system", data: { id: "system.state", at: "maintenance", order: 1, warnsWhenWaiting: true },
      code: undefined, load: () => pending.promise,
    };
    const { stay } = createStandinStay({ workspace: { kind: "solo" }, modules: [], parts: [part] });
    const stop = connectSettingsTab({ host: { ...fakeHost(), report(error) { seen.push(error); } }, stay, tab: {
      device: { form: "computer", carrier: null }, fill() {}, refresh() {}, settle() {}, close() {}, async open() {},
    } });
    if (leave) stop();
    pending.reject(fault);
    await new Promise<void>(done => queueMicrotask(done));
    if (!leave) stop();
    assert.deepEqual(seen, leave ? [] : [fault]);
  }
});

test("whoever is led to a setting finds the advanced part of its page open, and only then", { tags: ["config.unified-settings"] }, () => {
  const settings = loadRegisterSettings(["document.excluded-folders", "layout.text-width-default"]);
  const modules: ModuleState[] = [{ id: "document", name: { zh: "文档", en: "Documents" }, what: { zh: "文档", en: "Documents" }, state: "running", takes: [], settings }];
  const { stay } = createStandinStay({ workspace: { kind: "solo" }, modules }), folds: Folds = new Map();
  const tab = connectSettingsTab({ host: fakeHost("en"), stay, folds, tab: {
    device: { form: "computer", carrier: null }, fill() {}, refresh() {}, settle() {}, close() {}, async open() {},
  } });
  tab.leadTo("layout.text-width-default");
  assert.equal(folds.get("general")?.peek() ?? false, false);
  tab.leadTo("document.excluded-folders");
  assert.equal(folds.get("files")?.peek(), true);
  tab();
});

test("Maintenance follows a waiting record on the phone without opening the page and stops on disconnect", { tags: ["system.health-indicator"] }, () => {
  let notify!: Parameters<NonNullable<SettingsPartItem["code"]>>[1], stopped = 0, refreshes = 0;
  const part: SettingsPartItem = {
    id: "system.state", module: "system", data: { id: "system.state", at: "maintenance", order: 1, warnsWhenWaiting: true },
    code: (_, show) => { notify = show; show([]); return () => { stopped++; }; },
    async load() { throw Error("already running"); },
  };
  const { stay } = createStandinStay({ workspace: { kind: "solo" }, modules: [], parts: [part] });
  let page: TabPage | undefined;
  const stop = connectSettingsTab({ host: fakeHost("en"), stay, tab: {
    device: { form: "phone", carrier: null },
    fill(groups) { page = groups.flatMap(group => group.rows).filter(isPage).find(row => row.id === "maintenance"); },
    refresh() { refreshes++; }, settle() {}, close() {}, async open() {},
  } });
  assert.ok(page);
  assert.equal(page.warns(), false);
  const before = refreshes;
  notify([{ kind: "state", id: "problem", tone: "warn", name: { zh: "有些记录暂时读不了", en: "Unreadable records" } }]);
  assert.equal(page.warns(), true);
  assert.equal(page.value(), "Unreadable records");
  notify([]);
  assert.equal(page.warns(), false);
  assert.equal(page.value(), "");
  assert.equal(refreshes, before + 2);
  stop();
  assert.equal(stopped, 1);
});

test("General tells which kind of workspace the vault is, at its top and above every setting", { tags: ["identity.overview"] }, () => {
  const modules: ModuleState[] = [{ id: "ui", name: { zh: "界面", en: "UI" }, what: { zh: "界面", en: "UI" }, state: "running", takes: [], settings: loadRegisterSettings(["ui.language"]) }];
  const parts = [workspacePart, lookPart].map(({ id, data }): SettingsPartItem => ({ id, module: id.split(".")[0]!, data: data as never, code: () => {}, load: async () => () => {} }));
  for (const [workspace, words] of [[{ kind: "solo" }, "个人空间"], [{ kind: "team", name: "海岸鸟类", role: "member" }, "团队空间"]] as const) {
    const { stay } = createStandinStay({ workspace, modules });
    const general = buildTabGroups({ host: fakeHost("zh"), stay, modules, parts })[0]!.rows.filter(isPage).find(({ id }) => id === "general")!;
    assert.equal(general.value(), words);
    assert.deepEqual(general.groups.slice(1).map(({ rows }) => rows.map(({ id }) => id)), [["part:identity.workspace"], ["ui.language", "part:ui.look"]]);
  }
});

test("blank or invalid preference inputs keep their previous value before commit and after reopening", { tags: ["config.unified-settings"] }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-config-input-"));
  const file = path.join(dir, "settings.json");
  const env = domHost();
  t.after(() => { env.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });
  const [width, folder] = loadRegisterSettings(["layout.text-width-default", "lifecycle.archive-folder"]);
  assert.ok(width && folder);
  const seed = createStandinStay({ persistFile: file });
  await seed.stay.update(width.id, 900, "person");
  await seed.stay.update(folder.id, "Records", "person");
  const previous = { [width.id]: 900, [folder.id]: "Records" };

  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    env.flushFrames();
  };
  const openRow = async (stay: ReturnType<typeof createStandinStay>["stay"], setting: Setting) => {
    const box = env.dom.document.createElement("div");
    env.dom.document.body.append(box);
    const unmount = drawSettingRow(env.host, stay, setting, { zh: "测试功能", en: "Test feature" })(box);
    env.flushFrames();
    const input = box.querySelector<HTMLInputElement>(".orbit-plain-field-input");
    assert.ok(input, `${setting.id} field opened`);
    return { box, unmount, input };
  };
  const closeRow = async (row: Awaited<ReturnType<typeof openRow>>) => {
    row.input.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    row.unmount();
    await settle();
    row.box.remove();
  };
  const problemOnScreen = () => env.dom.document.querySelector(".orbit-field-frame-problem")?.textContent ?? "";

  const cases = [
    { setting: width, typed: "", problem: "This can't be empty" },
    { setting: width, typed: "12.5", problem: "Enter a whole number from 700 to 1700" },
    { setting: width, typed: "9999", problem: "Enter a whole number from 700 to 1700" },
    { setting: folder, typed: "   ", problem: "This can't be empty, so it wasn't saved" },
    { setting: folder, typed: "x".repeat(201), problem: "At most 200 characters" },
  ];
  for (const one of cases) {
    const stay = createStandinStay({ persistFile: file });
    const row = await openRow(stay.stay, one.setting);
    assert.equal(row.input.value, String(previous[one.setting.id]), "the field opens with the previous value");
    row.input.focus();
    row.input.value = one.typed;
    row.input.dispatchEvent(new env.win.Event("input", { bubbles: true }));
    await settle();
    assert.deepEqual(stay.values()[one.setting.id], previous[one.setting.id], "typing a blank or invalid value stores nothing");
    assert.deepEqual(stay.stats.updateCalls, [], "no write is sent before commit");
    assert.equal(row.input.value, one.typed, "an invalid edit stays visible so it can be corrected");
    assert.equal(problemOnScreen().includes(one.problem), false, "typing alone does not show a problem");
    row.input.dispatchEvent(new env.win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await settle();
    assert.deepEqual(stay.stats.updateCalls, [], "a commit attempt with a blank or invalid value sends no write");
    assert.deepEqual(stay.values()[one.setting.id], previous[one.setting.id], "the stored value is still the previous one");
    assert.ok(problemOnScreen().includes(one.problem), `${one.setting.id} says why the value can't be saved`);
    await closeRow(row);

    const again = await openRow(stay.stay, one.setting);
    assert.equal(again.input.value, String(previous[one.setting.id]), "reopening after Escape shows the previous value");
    assert.deepEqual(stay.values()[one.setting.id], previous[one.setting.id]);
    await closeRow(again);

    const reopened = createStandinStay({ persistFile: file });
    assert.deepEqual(reopened.values(), previous, "reopening the device keeps both previous preferences");
    const afterReopen = await openRow(reopened.stay, one.setting);
    assert.equal(afterReopen.input.value, String(previous[one.setting.id]), "after reopening the field shows the previous value");
    assert.equal(afterReopen.input.getAttribute("aria-errormessage"), null, "no validation error remains after discarding the edit");
    await closeRow(afterReopen);
  }
});

test("connectSettingsTab refreshes the open list of pages when a setting that a page tells changes elsewhere (ui-44)", () => {
  const module: ModuleState = { id: "sync", name: { zh: "同步", en: "Sync" }, what: { zh: "同步", en: "Sync" }, state: "running", takes: [], settings: loadRegisterSettings(["sync.method"]) };
  const stand = createStandinStay({ workspace: { kind: "solo" }, modules: [module] });
  let refreshes = 0;
  let lastGroups: readonly TabGroup[] = [];
  const fakeTab: SettingsTab = {
    device: { form: "computer", carrier: null },
    fill(groups) { lastGroups = groups; },
    refresh() { refreshes += 1; },
    settle() {},
    close() {},
    async open() {},
  };
  const host = fakeHost();
  const stop = connectSettingsTab({ host, stay: stand.stay, tab: fakeTab });
  try {
    const pagesRow = lastGroups.flatMap(g => g.rows).filter(isPage);
    const sync = pagesRow.find(p => p.id === "sync");
    assert.ok(sync, "Sync page present");
    assert.equal(sync.value(), "Obsidian Sync");
    const before = refreshes;
    stand.setRemote("sync.method", "none", "device");
    assert.ok(refreshes > before, "tab refreshed on remote tells change");
    assert.equal(sync.value(), "不同步");
  } finally {
    stop();
  }
});

test("a locked list still shows the saved draft unmodified without exposing add or remove controls", { tags: ["config.team-policy"] }, () => {
  const env = domHost(), [folders] = loadRegisterSettings(["document.excluded-folders"]);
  const { stay } = createStandinStay({
    workspace: { kind: "team", name: "Team", role: "member" },
    initial: { [folders!.id]: ["Templates"] },
    locked: { [folders!.id]: { act: "act:1", at: 1, by: { kind: "person", id: "ada", name: "Ada" }, device: "desk" } },
  });
  const draft = "Fieldwork/Notes  to review";
  env.keep.write(JSON.stringify(["config", folders!.id, stay.me]), { values: { value: draft }, since: { value: "" } });
  const box = env.dom.document.body;
  const stop = drawSettingRow(env.host, stay, folders!, folders!.name)(box);
  try {
    assert.ok(box.querySelector(".orbit-setting-row-said")?.textContent?.includes(draft));
    assert.equal(box.querySelectorAll(".orbit-setting-list-editor :is(input, button)").length, 0);
    assert.deepEqual(stay.setting(folders!), ["Templates"]);
  } finally { stop(); env.dispose(); }
});

test("a maintainer cannot offer a private AlphainO instruction as a team lock", { tags: ["config.team-policy"] }, () => {
  const env = domHost(), { stay } = createStandinStay({ workspace: { kind: "team", name: "Team", role: "maintainer" } });
  const box = env.dom.document.body;
  const stop = drawSettingRow(env.host, stay, instructions as never, instructions.name)(box);
  try {
    assert.equal(canLockValue(instructions, "Private"), false);
    assert.equal(box.querySelectorAll(".orbit-setting-row-head button").length, 0);
    assert.equal(box.querySelector(".orbit-setting-row-name")?.textContent, instructions.name.en);
  } finally { stop(); env.dispose(); }
});

test("an unset personal row shows a maintainer no team line and one act beside the name", { tags: ["config.team-policy", "guard.mass-deletion"] }, async () => {
  const env = domHost(), [limit] = loadRegisterSettings(["guard.deletion-limit"]);
  assert.ok(limit);
  const settle = async () => { await new Promise(resolve => setTimeout(resolve, 0)); env.flushFrames(); };
  const box = env.dom.document.body;
  const texts = (all: NodeListOf<Element>) => [...all].map(one => one.textContent ?? "");
  const headActs = () => texts(box.querySelectorAll(".orbit-setting-row-head button"));
  const noteActs = () => texts(box.querySelectorAll(".orbit-setting-row-note .orbit-unfolding-action"));
  const said = () => box.querySelector(".orbit-setting-row-note .orbit-setting-row-said")?.textContent ?? "";
  const press = async (one: Element | null) => { assert.ok(one, "the act stands there"); (one as HTMLElement).click(); await settle(); };
  const head = () => [...box.querySelectorAll<HTMLButtonElement>(".orbit-setting-row-head button")].find(one => one.textContent?.includes("Set for the team") || one.textContent?.includes("Lock for team")) ?? null;
  const line = (name: string) => env.dom.document.querySelector(`[data-line="${limit.id}.${name}"]`);
  const team = { kind: "team", name: "Team", role: "maintainer" } as const;

  const maintainer = createStandinStay({ workspace: team });
  const stop = drawSettingRow(env.host, maintainer.stay, limit, limit.name)(box);
  await settle();
  assert.equal(said(), "");
  assert.deepEqual(noteActs(), []);
  assert.deepEqual(headActs(), ["Set for the team"]);
  await press(head());
  assert.deepEqual([line("suggest")?.textContent, line("lock")?.textContent], ["Suggest for team", "Lock for team"]);
  await press(line("suggest"));
  assert.deepEqual(maintainer.stats.updateCalls, [{ id: limit.id, value: 100, scope: "team" }]);
  assert.match(said(), /^Set for the team to /);
  assert.deepEqual(noteActs(), ["Withdraw team suggestion"]);
  assert.deepEqual(headActs(), ["Lock for team"]);
  await press(head());
  assert.deepEqual(maintainer.stats.updateCalls.at(-1), { id: limit.id, value: 100, scope: "team", lock: true });
  assert.deepEqual(noteActs(), ["Unlock"]);
  await press(box.querySelector(".orbit-setting-row-note .orbit-unfolding-action"));
  assert.deepEqual(maintainer.stats.updateCalls.at(-1), { id: limit.id, value: 100, scope: "team", lock: false });
  stop();

  const member = createStandinStay({
    workspace: { kind: "team", name: "Team", role: "member" },
    initial: { [limit.id]: 50 },
    teamSuggested: { [limit.id]: 20 },
  });
  const stopMember = drawSettingRow(env.host, member.stay, limit, limit.name)(box);
  await settle();
  assert.match(said(), /^The team suggests: /);
  assert.deepEqual(noteActs(), []);
  assert.equal(headActs().some(text => text.includes("Lock") || text.includes("Set for the team")), false);
  stopMember();
  env.dispose();
});

test("what a maintainer typed reaches the team, and a second press writes nothing", { tags: ["config.team-policy", "guard.mass-deletion"] }, async () => {
  const env = domHost(), [limit] = loadRegisterSettings(["guard.deletion-limit"]);
  assert.ok(limit);
  const settle = async (ms = 0) => { await new Promise(resolve => setTimeout(resolve, ms)); env.flushFrames(); };
  const box = env.dom.document.body;
  const press = async (one: Element | null) => { assert.ok(one, "the act stands there"); (one as HTMLElement).click(); await settle(); };
  const head = () => [...box.querySelectorAll<HTMLButtonElement>(".orbit-setting-row-head button")].find(one => one.textContent?.includes("Set for the team") || one.textContent?.includes("Lock for team")) ?? null;
  const line = (name: string) => env.dom.document.querySelector(`[data-line="${limit.id}.${name}"]`);
  const publish = async () => { const item = line("suggest") ?? line("lock"); if (item) await press(item); else await press(head()); };
  const team = { kind: "team", name: "Team", role: "maintainer" } as const;

  const slow = createStandinStay({ workspace: team });
  const stay = {
    ...slow.stay,
    async update(...args: Parameters<typeof slow.stay.update>) {
      await new Promise(done => setTimeout(done, 40));
      return slow.stay.update(...args);
    },
  };
  const stop = drawSettingRow(env.host, stay, limit, limit.name)(box);
  await settle();
  const input = box.querySelector<HTMLInputElement>(".orbit-plain-field-input");
  assert.ok(input, "the field of the number stands there");
  input.focus();
  input.value = "20";
  input.dispatchEvent(new env.win.Event("input", { bubbles: true }));
  await press(head());
  await publish();
  await settle(120);
  assert.deepEqual(slow.stats.updateCalls, [{ id: limit.id, value: 20, scope: "person" }, { id: limit.id, value: 20, scope: "team" }]);
  stop();

  const twice = createStandinStay({ workspace: team, initial: { [limit.id]: 50 }, teamSuggested: { [limit.id]: 20 } });
  const stopTwice = drawSettingRow(env.host, twice.stay, limit, limit.name)(box);
  await settle();
  const withdraw = box.querySelector<HTMLButtonElement>(".orbit-setting-row-note .orbit-unfolding-action");
  assert.ok(withdraw, "the way back stands on the row");
  withdraw.click();
  withdraw.click();
  await settle(60);
  assert.deepEqual(twice.stats.updateCalls, [{ id: limit.id, value: null, scope: "team" }]);
  stopTwice();
  env.dispose();
});

test("a maintainer replaces the team's value in one write and keeps his own when he withdraws it", { tags: ["config.team-policy", "guard.mass-deletion"] }, async () => {
  const env = domHost(), [limit] = loadRegisterSettings(["guard.deletion-limit"]);
  assert.ok(limit);
  const settle = async () => { await new Promise(resolve => setTimeout(resolve, 0)); env.flushFrames(); };
  const box = env.dom.document.body;
  const press = async (one: Element | null) => { assert.ok(one, "the act stands there"); (one as HTMLElement).click(); await settle(); };
  const head = () => [...box.querySelectorAll<HTMLButtonElement>(".orbit-setting-row-head button")].find(one => one.textContent?.includes("Set for the team") || one.textContent?.includes("Lock for team")) ?? null;
  const line = (name: string) => env.dom.document.querySelector(`[data-line="${limit.id}.${name}"]`);
  const said = () => box.querySelector(".orbit-setting-row-note .orbit-setting-row-said")?.textContent ?? "";

  const own = createStandinStay({
    workspace: { kind: "team", name: "Team", role: "maintainer" },
    initial: { [limit.id]: 50 },
    teamSuggested: { [limit.id]: 20 },
  });
  const stop = drawSettingRow(env.host, own.stay, limit, limit.name)(box);
  await settle();
  assert.match(said(), /^The team suggests: /);
  await press(head());
  await press(line("suggest"));
  assert.deepEqual(own.stats.updateCalls, [{ id: limit.id, value: 50, scope: "team" }]);
  assert.match(said(), /^Set for the team to /);
  await press(box.querySelector(".orbit-setting-row-note .orbit-unfolding-action"));
  assert.deepEqual(own.stats.updateCalls.at(-1), { id: limit.id, value: null, scope: "team" });
  const kept = own.stay.explain(limit);
  assert.equal(kept.value, 50);
  assert.equal(kept.from, "person");
  assert.equal(kept.team, undefined);
  assert.equal(said(), "");
  stop();
  env.dispose();
});

test("a team act writes nothing while the field holds words the setting does not have", { tags: ["config.team-policy", "guard.mass-deletion"] }, async () => {
  const env = domHost(), [limit] = loadRegisterSettings(["guard.deletion-limit"]);
  assert.ok(limit);
  const settle = async (ms = 0) => { await new Promise(resolve => setTimeout(resolve, ms)); env.flushFrames(); };
  const box = env.dom.document.body;
  const press = async (one: Element | null) => { assert.ok(one, "the act stands there"); (one as HTMLElement).click(); await settle(); };
  const head = () => [...box.querySelectorAll<HTMLButtonElement>(".orbit-setting-row-head button")].find(one => one.textContent?.includes("Set for the team")) ?? null;
  const line = (name: string) => env.dom.document.querySelector(`[data-line="${limit.id}.${name}"]`);
  const team = { kind: "team", name: "Team", role: "maintainer" } as const;
  const type = (input: HTMLInputElement, raw: string) => { input.focus(); input.value = raw; input.dispatchEvent(new env.win.Event("input", { bubbles: true })); };
  const refused = (id: string, value: unknown) => id === limit.id && value === 20
    ? Object.assign(new Error("refused"), { says: { zh: "个人写入被拒绝。", en: "Personal write refused." } })
    : null;

  const run = async (act: "suggest" | "lock", prepare: (input: HTMLInputElement, standin: ReturnType<typeof createStandinStay>) => void, refuse?: (id: string, value: unknown) => Error | null) => {
    const standin = createStandinStay({ workspace: team, ...(refuse ? { refuse } : {}) });
    const stop = drawSettingRow(env.host, standin.stay, limit, limit.name)(box);
    await settle();
    const input = box.querySelector<HTMLInputElement>(".orbit-plain-field-input");
    assert.ok(input, "the field of the number stands there");
    prepare(input, standin);
    await press(head());
    await press(line(act));
    await settle(60);
    const out = { calls: [...standin.stats.updateCalls], shown: input.value };
    stop();
    return out;
  };

  for (const act of ["suggest", "lock"] as const) {
    const invalid = await run(act, input => type(input, "999"));
    assert.deepEqual(invalid.calls, [], `${act} with a value that is no number from 0 to 100`);
    assert.equal(invalid.shown, "999");

    const personal = await run(act, input => type(input, "20"), refused);
    assert.equal(personal.calls.some(one => one.scope === "team"), false, `${act} after the personal write was refused`);
    assert.equal(personal.shown, "20");

    const overtaken = await run(act, (input, standin) => { type(input, "20"); standin.setRemote(limit.id, 60, "person"); });
    assert.deepEqual(overtaken.calls, [], `${act} after another device wrote`);
    assert.equal(overtaken.shown, "20");
  }
  env.dispose();
});



test("turning off Git sync does not choose Obsidian Sync or change live backup", { tags: ["sync.method-choice"] }, () => {
  assert.deepEqual(shortValueOf(gitCarries, false), ["关", "Off"]);
  assert.deepEqual(shortValueOf(gitCarries, true), ["开", "On"]);
  assert.match(gitCarries.name.en, /Git sync/);
});

test("canLockValue and lockWords respect Setting.locks, device scope, and maintainer role", { tags: ["config.team-policy"] }, () => {
  const loaded = loadRegisterSettings(["notify.mentions", "notify.system-banners"]);
  const mentions = loaded.find(s => s.id === "notify.mentions")!;
  const banners = loaded.find(s => s.id === "notify.system-banners")!;
  const { locks: _omit, ...anyLock } = mentions;
  const noLock = { ...mentions!, locks: [] as readonly boolean[] };
  const offOnly = { ...mentions!, locks: [false] as readonly boolean[] };
  const bothLock = { ...mentions!, locks: [true, false] as readonly boolean[] };

  assert.equal(canLockValue(anyLock, true), true);
  assert.equal(canLockValue(anyLock, false), true);
  assert.equal(canLockValue(anyLock, null), false);
  assert.equal(canLockValue(noLock, true), false);
  assert.equal(canLockValue(noLock, false), false);
  assert.equal(canLockValue(offOnly, false), true);
  assert.equal(canLockValue(offOnly, true), false);
  assert.equal(canLockValue(bothLock, true), true);
  assert.equal(canLockValue(bothLock, false), true);
  assert.equal(canLockValue(banners!, "plain"), false);

  const stamp = { act: "a1", at: new Date(2026, 11, 29, 10, 0, 0).getTime(), by: { kind: "person" as const, id: "u1", name: "Ada" }, device: "d1" };
  const memberWords = lockWords({ value: false, from: "team", locked: true, wrote: stamp });
  assert.match(memberWords![0], /可以请对方修改/);
  assert.match(memberWords![1], /ask them to change it/);

  const maintainerWords = lockWords({ value: false, from: "team", locked: true, wrote: stamp }, { canUnlock: true, value: ["关", "Off"] });
  assert.equal(maintainerWords![0], "维护者 Ada 已为团队锁定为「关」");
  assert.equal(maintainerWords![1], "Maintainer Ada locked this for the team to “Off”");

  const anonymousMaintainerWords = lockWords({ value: false, from: "team", locked: true, wrote: null }, { canUnlock: true, value: ["关", "Off"] });
  assert.equal(anonymousMaintainerWords![0], "已为团队锁定为「关」");
  assert.equal(anonymousMaintainerWords![1], "Locked for the team to “Off”");
});

test("search result heading for an inlined single Advanced setting opens the parent page, never a nonexistent .advanced subpage (ui-101)", () => {
  const env = domHost();
  try {
    (env.host.language as { value: "zh" | "en" }).value = "en";
    const cssSetting = loadRegisterSettings(["export.pdf-custom-css"])[0]!;
    const pdfSetting = loadRegisterSettings(["export.replace-builtin-pdf"])[0]!;
    const exportMod: ModuleState = {
      id: "export", name: { zh: "导出", en: "Export" }, what: { zh: "导出", en: "Export" },
      state: "running", takes: [], settings: [pdfSetting, cssSetting],
    };
    const stand = createStandinStay({ workspace: { kind: "solo" }, modules: [exportMod] });
    const opened: [readonly string[], string | undefined][] = [];
    let lastGroups: readonly TabGroup[] = [];
    const fakeTab: SettingsTab = {
      device: { form: "computer", carrier: null },
      fill(groups) { lastGroups = groups; },
      refresh() {},
      settle() {},
      close() {},
      async open(p, r) { opened.push([p, r]); },
    };
    const now = search();
    now.query.value = "CSS";
    const stop = connectSettingsTab({ host: env.host, stay: stand.stay, tab: fakeTab, finds: { now, commands: () => [] } });
    try {
      const findRow = lastGroups.find(g => g.id === "orbit.find")?.rows[0] as TabRow | undefined;
      assert.ok(findRow, "search row present");
      const container = env.dom.document.createElement("div");
      env.dom.document.body.appendChild(container);
      const cleanup = findRow.draw(container);
      try {
        env.flushFrames();
        const headingBtn = container.querySelector(".orbit-setting-found-where button, .orbit-setting-found button") as HTMLButtonElement | null;
        assert.ok(headingBtn, "search result heading button rendered");
        assert.ok(!headingBtn.textContent?.includes("?"), `heading should use middle dot, not ?: ${headingBtn.textContent}`);
        headingBtn.click();
        assert.deepEqual(opened, [[["writing"], "export.pdf-custom-css"]]);
      } finally {
        cleanup();
      }
    } finally {
      stop();
    }
  } finally {
    env.dispose();
  }
});

test("empty dynamic settings part hides its row and empty host group, and restores both on next non-empty emission (ui-98)", () => {
  const env = domHost();
  try {
    let emit!: (lines: readonly any[]) => void;
    const part: SettingsPartItem = {
      id: "system.state",
      module: "system",
      data: { id: "system.state", at: "maintenance", order: 10 },
      code: (_stay, tell) => { emit = tell; tell([{ kind: "todo", id: "w1", says: { zh: "发现问题", en: "Issue found" } }]); return () => {}; },
      load: async () => (_stay, tell) => { emit = tell; tell([]); return () => {}; },
    };
    const stand = createStandinStay({ workspace: { kind: "solo" }, modules: [], parts: [part] });
    const groupEl = env.dom.document.createElement("div");
    groupEl.className = "setting-group";
    const itemsEl = env.dom.document.createElement("div");
    itemsEl.className = "setting-items";
    const rowEl = env.dom.document.createElement("div");
    rowEl.className = "setting-item orbit-settings-row";
    const ctrlEl = env.dom.document.createElement("div");
    ctrlEl.className = "setting-item-control";
    rowEl.appendChild(ctrlEl);
    itemsEl.appendChild(rowEl);
    groupEl.appendChild(itemsEl);
    env.dom.document.body.appendChild(groupEl);
    const cleanup = drawPartRow(env.host, stand.stay, part)(ctrlEl);
    try {
      env.flushFrames();
      assert.equal(rowEl.hasAttribute("data-empty"), false, "visible while warning exists");
      assert.equal(groupEl.hasAttribute("data-orbit-empty"), false);
      emit([]);
      env.flushFrames();
      assert.equal(rowEl.hasAttribute("data-empty"), true, "empty part hides its row");
      assert.equal(groupEl.hasAttribute("data-orbit-empty"), true, "host group hides when all rows are empty");
      emit([{ kind: "todo", id: "w2", says: { zh: "新警告", en: "New warning" } }]);
      env.flushFrames();
      assert.equal(rowEl.hasAttribute("data-empty"), false, "row restored on next update");
      assert.equal(groupEl.hasAttribute("data-orbit-empty"), false, "host group restored on next update");
    } finally {
      cleanup();
    }
  } finally {
    env.dispose();
  }
});

test("firstStart closes its dialog and does not invoke finishStart after stay.signal aborts (ui-78)", async () => {
  const env = domHost();
  try {
    const lang = loadRegisterSettings(["ui.language"])[0]!;
    const uiMod: ModuleState = { id: "ui", name: { zh: "界面", en: "UI" }, what: { zh: "界面", en: "UI" }, state: "running", takes: [], settings: [lang] };
    const ac = new AbortController();
    const stand = createStandinStay({ workspace: { kind: "solo" }, modules: [uiMod] });
    const stay = { ...stand.stay, signal: ac.signal };
    const calls: string[] = [];
    const me = {
      call: async (op: { id: string }) => {
        calls.push(op.id);
        if (op.id === "config.begin-start") return { out: { show: true, again: false, settings: ["ui.language"] } };
        if (ac.signal.aborted) throw new Error("Refusal: the callback is over");
        return { out: {} };
      },
    };
    const ui = { host: env.host, lines: () => [] };
    await firstStart(ui as any, me as any, stay, "computer");
    env.flushFrames();
    assert.ok(env.dom.document.querySelector(".orbit-dialog"), "first-start dialog opened");
    ac.abort();
    env.flushFrames();
    assert.equal(env.dom.document.querySelector(".orbit-dialog"), null, "dialog closes when stay lifetime aborts");
    assert.deepEqual(calls, ["config.begin-start"], "finishStart must not be called on stale lifetime");
    assert.deepEqual(env.errors, [], "no uncaught callback error reported");
  } finally {
    env.dispose();
  }
});

test("config module skill text names only declared operations (ui-90)", () => {
  const text = `${configContract.skill?.zh ?? ""} ${configContract.skill?.en ?? ""}`;
  assert.doesNotMatch(text, /\bconfig\.(list|explain)\b/);
  assert.match(text, /\bconfig\.update\b/);
});
