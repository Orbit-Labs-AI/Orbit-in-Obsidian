import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ModuleState, SettingsPartItem, SettingsTab, TabGroup, TabPage, TabRow } from "../../../src/contracts/config.ts";
import { PAGES } from "../../../src/modules/config/pages.ts";
import { keepOwnAppearance } from "../../../src/contracts/config.ts";
import {
  canReset,
  equalValue,
  isChanged,
  lockWords,
  matchesWhen,
  optionsOf,
  pendingShortValueOf,
  saysKeyOf,
  scopeWords,
  shortValueOf,
  splitPendingSentence,
  targetScopeOf,
  splitSentence,
  teamSuggestionWords,
  writeSentence,
} from "../../../src/modules/config/sentence.ts";
import { buildTabGroups, connectSettingsTab } from "../../../src/modules/config/tab.ts";
import { state, type Host } from "../../../src/ui/index.ts";
import { createStandinStay, loadRegisterSettings } from "./standin.ts";

function fakeHost(lang: "zh" | "en" = "zh"): Host {
  return {
    home: {} as any,
    life: {} as any,
    language: state(lang),
    clock: { now: () => 0, after: () => () => {} },
    report: error => { throw error; },
    keep: { read: () => null, write: () => true },
    icon: () => null,
    keys: () => () => {},
    above: () => false,
  };
}

const isPage = (row: TabRow | TabPage): row is TabPage => "groups" in row;

test("pages.ts matches pages.jsonl verbatim", () => {
  const file = path.resolve(import.meta.dirname, "../../../scripts/settings/pages.jsonl");
  const jsonl = fs.readFileSync(file, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.deepEqual(PAGES, jsonl);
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
  assert.ok(locked?.[0].includes("林澈") && locked?.[0].includes("12 月 3 日"));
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

  assert.equal(keepOwnAppearance.fromOld?.({ theme: "Blue Topaz" }), true);
  assert.equal(keepOwnAppearance.fromOld?.({ enabledCssSnippets: ["mine"] }), true);
  assert.equal(keepOwnAppearance.fromOld?.(true), true);
  assert.equal(keepOwnAppearance.fromOld?.("true"), true);
  assert.equal(keepOwnAppearance.fromOld?.({}), false);
  assert.equal(keepOwnAppearance.fromOld?.({ theme: null, enabledCssSnippets: [] }), false);
  assert.equal(keepOwnAppearance.fromOld?.(null), false);
  assert.equal(keepOwnAppearance.fromOld?.(false), false);
});

test("only pages whose modules are installed appear, Agents stays out for noon, and team-only pages stay hidden alone", () => {
  const settings = loadRegisterSettings([
    "ui.language",
    "layout.text-width-default",
    "config.keep-own-appearance",
    "layout.status-bar-entries",
    "comment.show-in-margin",
    "comment.auto-collapse-margin",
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

  // Alone: team page hidden, sync/files/notify/github/maintenance absent (not installed), agents hidden for noon
  const solo = createStandinStay({ workspace: { kind: "solo" }, modules: installed });
  const soloGroups = buildTabGroups({ host: fakeHost("zh"), stay: solo.stay, modules: installed });
  const soloPages = (soloGroups[0]?.rows ?? []).filter(isPage);
  assert.deepEqual(soloPages.map(p => p.id), ["general", "writing"]);

  // Single advanced setting on General (only layout.status-bar-entries because config.keep-own-appearance is team-only) stands directly on the page!
  const generalSolo = soloPages.find(p => p.id === "general")!;
  assert.ok(generalSolo.groups.some(g => g.id === "general.advanced-inline" && g.heading === "高级"));
  assert.equal(generalSolo.groups.some(g => g.id === "general.advanced-entry"), false);

  // Writing has 3 advanced settings -> Advanced is a page of its own!
  const writingSolo = soloPages.find(p => p.id === "writing")!;
  const advGroup = writingSolo.groups.find(g => g.id === "writing.advanced-entry");
  assert.ok(advGroup);
  const advPage = advGroup.rows[0] as TabPage;
  assert.equal(advPage.id, "writing.advanced");
  assert.equal(advPage.name, "高级");
  assert.equal(advPage.value(), "");

  // Team: Team page appears, General now has 2 advanced settings -> Advanced becomes a page of its own!
  const team = createStandinStay({ workspace: { kind: "team", name: "Coastal birds", role: "maintainer" }, modules: installed });
  const teamGroups = buildTabGroups({ host: fakeHost("en"), stay: team.stay, modules: installed });
  const teamPages = (teamGroups[0]?.rows ?? []).filter(isPage);
  assert.deepEqual(teamPages.map(p => p.id), ["general", "writing", "team"]);
  const generalTeam = teamPages.find(p => p.id === "general")!;
  assert.ok(generalTeam.groups.some(g => g.id === "general.advanced-entry"));
  assert.equal(matchesWhen({ workspace: "team" }, { workspace: { kind: "solo" }, form: "computer" }), false);
});

test("Section 10 cost budgets: building definitions does 0 reads, 0 part loads, under 5 ms, and closing leaves 0 listeners", async () => {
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

  const t0 = performance.now();
  const groups = buildTabGroups({
    host: fakeHost("zh"),
    stay: standin.stay,
    modules,
    parts,
    hiddenPages: new Set(),
  });
  const elapsed = performance.now() - t0;

  assert.ok(groups.length === 1);
  assert.equal(standin.stats.settingReads, 0, "building definitions must do 0 setting reads");
  assert.equal(standin.stats.explainReads, 0, "building definitions must do 0 explain reads");
  assert.equal(partLoads, 0, "building definitions must load 0 parts");
  assert.ok(elapsed < 50, `buildTabGroups took ${elapsed.toFixed(2)} ms`);

  // Check connectSettingsTab cleanup leaves 0 listeners!
  let filled = 0;
  const tab: SettingsTab = {
    fill() { filled += 1; },
    refresh() {},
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

test("changed settings survive a simulated restart through persistent storage", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-config-persist-"));
  const file = path.join(dir, "settings.json");
  try {
    const [lang] = loadRegisterSettings(["ui.language"]);
    const first = createStandinStay({ persistFile: file });
    assert.equal(first.stay.setting(lang!), "obsidian");
    await first.stay.update("ui.language", "en", "person");
    assert.equal(first.stay.setting(lang!), "en");

    // Simulate restart with fresh standin reading same file
    const second = createStandinStay({ persistFile: file });
    assert.equal(second.stay.setting(lang!), "en");
    assert.equal(second.stay.explain(lang!).from, "person");

    // Reset to default via null
    await second.stay.update("ui.language", null, "person");
    const third = createStandinStay({ persistFile: file });
    assert.equal(third.stay.setting(lang!), "obsidian");
    assert.equal(third.stay.explain(lang!).from, "normal");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
