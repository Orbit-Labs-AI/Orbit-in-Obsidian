import assert from "node:assert/strict";
import { test } from "node:test";
import { modules } from "../../../src/modules/index.ts";
import { contract, implement, Orbit, updateSettings, type Json, type Module, type Setting } from "../../../src/kernel/index.ts";
import { readSources } from "../../../src/modules/transfer/surface.ts";
import { LEGACY_SETTINGS } from "../../../src/modules/transfer/legacy-settings.ts";
import { Switch, type Device as TransferDevice } from "../../../src/modules/transfer/engine.ts";
import { PERSONAL_LEGACY_PLUGINS, TEAM_LEGACY_PLUGINS } from "../../../src/modules/transfer/plugins.ts";
import { World, Device as TestDevice } from "../../kit/world/world.ts";

const conf = ".obsidian/", pluginsDir = conf + "plugins/";
const obsidianLocal = (entries: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, JSON.stringify(value)]));
const teamIds = [...TEAM_LEGACY_PLUGINS], personalIds = [...PERSONAL_LEGACY_PLUGINS];

function setup(ids: readonly string[]) {
  const files = new Map<string, string>([[conf + "community-plugins.json", JSON.stringify(["outside", ...ids, "orbit"])] ]);
  const storage: Record<string, string> = {};
  let local: import("../../../src/contracts/transfer.ts").Kept | undefined;
  const machine = {
    config: ".obsidian", installed: () => [...ids], live: () => [] as string[], unsupported: () => false, desktop: true,
    support: {}, busy: () => "", current: () => true,
    read: async (path: string) => files.get(path) ?? null,
    exists: async (path: string) => files.has(path) || [...files.keys()].some(key => key.startsWith(path + "/")),
    async replace(path: string, before: string, after: string, check: () => void) {
      check(); files.set(path, after);
    },
    async save(value: import("../../../src/contracts/transfer.ts").Kept) { local = structuredClone(value); },
    async saved() { return structuredClone(local); },
    local: (matches: (key: string) => boolean) => Object.fromEntries(Object.entries(storage).filter(([key]) => matches(key))),
    reload: () => {}, refreshKeys: async () => {},
  } satisfies TransferDevice;
  return { files, storage, machine, awake: (stay?: Parameters<Switch["awake"]>[0]) => new Switch(machine).awake(stay) };
}

function oneSettingModule(option: Setting): Module {
  const of = contract({ id: option.id.split(".")[0]!, name: { zh: option.id, en: option.id }, fixed: true, settings: [option] });
  return { of, load: async () => ({ default: implement(of, () => ({})) }) };
}

async function openKernel(mods: readonly Module[], kind: "team" | "solo", person: string) {
  const world = new World(17), device = new TestDevice(world, mods, person);
  const orbit = await world.finish(Orbit.open(device.host(), mods, {
    ...device.setup(), workspace: { kind, name: "Legacy" }, person, language: "en", environment: { role: "maintainer" },
  }));
  await world.finish(orbit.still());
  return { world, orbit, close: () => world.finish(orbit.close()) };
}

interface Sample { readonly raw: Json; readonly siblings?: Record<string, Json>; readonly expected?: unknown }

function sampleFor(option: Setting, field: string, entry: NonNullable<Setting["replaces"]>[number]): Sample {
  const fixed: Record<string, Sample> = {
    "notify.system-banners/enabled": { raw: false, siblings: { previews: false } },
    "notify.system-banners/previews": { raw: true, siblings: { enabled: true } },
    "card.show-in/livePreview": { raw: false, siblings: { readingView: true } },
    "card.show-in/readingView": { raw: false, siblings: { livePreview: true } },
    "split.layout/splitActive": { raw: false },
    "split.layout/layout": { raw: option.normal === "lists" ? "panes" : "lists" },
    "system.guide-note/guidePage": { raw: "Guides/Legacy Guide.md" },
    "guidePage/guidePage": { raw: "Guides/Legacy Guide.md" },
    "layout.text-width-default/textWidthDefault": { raw: 80 },
    "card.fetch-online/offline": { raw: false },
    "detail.open-notes/openIn": { raw: "tab" },
    "layout.status-bar-entries/textWidthSlider": { raw: false },
    "calendar.reminders/remindersEnabled": { raw: false, expected: false },
    "decision.tie-breaker/team.tieBreaker": { raw: "linwei", expected: "gh-linwei" },
    "document.excluded-folders/excludedFolders": { raw: ["OnlyLegacyFolder"], expected: ["OnlyLegacyFolder"] },
    "git.ask-github-first/remoteHeadProbe": { raw: true, expected: true },
    "git.program/gitBinary": { raw: "/opt/legacy/git", expected: "/opt/legacy/git" },
    "identity.member-folder/memberRoot": { raw: "LegacyMembers", expected: "LegacyMembers" },
    "identity.roster-note/rosterSource": { raw: "Team/LegacyRoster.md", expected: "Team/LegacyRoster.md" },
    "identity.weekly-folder/weeklyFolder": { raw: "Legacy/{name}", expected: "Legacy/{name}" },
    "lifecycle.archive-folder/archive": { raw: "LegacyArchive", expected: "LegacyArchive" },
  };
  const direct = fixed[option.id + "/" + field] ?? (field === "guidePage" ? fixed["guidePage/guidePage"] : undefined)
    ?? (field === "foldMinutes" ? { raw: 75 } : undefined)
    ?? (field === "hiddenExtensions" ? { raw: ["PDF", "md"] } : undefined);
  if (direct) {
      const rawExpected = direct.expected !== undefined ? direct.expected : entry.read!(direct.raw);
      return { ...direct, expected: option.type.check(rawExpected, option.id) };
    }
  if (!entry.read) throw new Error("missing explicit sample for " + option.id + " " + field);
  const pool: Json[] = [
    !option.normal, true, false, "device", "lists", "human", "reuse", "text", "dark", "center", "compact", "date", "preview",
    "reading", "zh", "en", "obsidian-git", "git", "gh", "token", 45, 640, 340, 600, 90, 150, "https://forge.example.com/api/v3",
    "Docs", ["Docs/"], ["Docs"], ["md", "canvas"], { a: 1 }, "section", "team_prop",
  ];
  for (const raw of pool) {
    let value: unknown;
    try { value = entry.read(raw); } catch { continue; }
    if (value === undefined) continue;
    try { option.type.check(value, option.id); } catch { continue; }
    if (!assert.deepStrictEqual) continue;
    if (JSON.stringify(value) === JSON.stringify(option.normal)) continue;
    return { raw, expected: option.type.check(value, option.id) };
  }
  throw new Error("no non-default sample for " + option.id + " " + field);
}

function nested(field: string, raw: Json): Record<string, Json> {
  const parts = field.split(".");
  const out: Record<string, Json> = {};
  let cur: Record<string, Json> = out;
  for (const part of parts.slice(0, -1)) cur = (cur[part] = {}) as Record<string, Json>;
  cur[parts.at(-1)!] = raw;
  return out;
}

function legacyFilesFor(plugin: string, field: string, sample: Sample): Map<string, string> {
  const files = new Map<string, string>();
  const put = (path: string, value: unknown) => files.set(path, JSON.stringify(value));
  const dataPath = pluginsDir + plugin + "/data.json";
  if (field === "access.enforce") { put("Tools/obsidian/access.json", { schema: 1, enforce: sample.raw }); return files; }
  if (field === "team.tieBreaker") { put("Collaboration/team/team.json", { schema: 1, tieBreaker: sample.raw }); return files; }
  if (field === "protection.privateFolder") { put("Tools/obsidian/protection.json", { schema: 1, privateFolder: sample.raw }); return files; }
  if (field === "rosterSource") { put("Collaboration/team/scope.json", { version: 1, rosterSource: sample.raw }); return files; }
  if (field === "watchedFolders" || field === "excludedFolders") {
    if (plugin === "orbit-board") put("Collaboration/team/scope.json", { version: 1, [field]: sample.raw });
    else if (plugin === "orbit-personal") put("Orbit/data/scope.json", { schema: 1, [field]: sample.raw });
    else put(dataPath, { [field]: sample.raw });
    return files;
  }
  if (plugin === "orbit-sync" && field !== "remoteHeadProbe") {
    put(pluginsDir + "orbit-sync/device.json", { enabled: true, [field]: sample.raw });
    put(dataPath, {});
    return files;
  }
  if (plugin === "orbit-tweet-card" && field !== "language") {
    put(dataPath, { settings: { ...sample.siblings, [field]: sample.raw } });
    return files;
  }
  const body = field.includes(".") ? nested(field, sample.raw) : { [field]: sample.raw };
  put(dataPath, { ...body, ...sample.siblings });
  return files;
}

test("AU-13: production takeover catalog matches every declared Setting with replaces across modules", { tags: ["transfer.plugin-takeover", "config.unified-settings"] }, () => {
  const declared = modules.flatMap(({ of }) => of.settings ?? []).filter(option => option.replaces?.length);
  assert.equal(LEGACY_SETTINGS.length, declared.length);
  assert.deepEqual(LEGACY_SETTINGS.map(option => option.id).sort(), declared.map(option => option.id).sort());
  assert.equal(new Set(LEGACY_SETTINGS.map(option => option.id)).size, LEGACY_SETTINGS.length);
});

test("AU-13: every declared Setting.replaces key across modules transfers its legacy value on first awake", { tags: ["transfer.plugin-takeover", "config.unified-settings"] }, async t => {
  const declared = modules.flatMap(({ of }) => of.settings ?? []);
  const withReplaces = declared.filter(option => option.replaces?.length);
  const allKeys = withReplaces.flatMap(option => option.replaces!.map(entry => entry.key));
  assert.ok(allKeys.length >= 110, "expected the declared legacy setting surface");
  const seenKeys: string[] = [], failures: string[] = [];
  const modulesWithCoverage = new Set<string>();
  for (const option of withReplaces) {
    for (const entry of option.replaces!) {
      seenKeys.push(entry.key);
      const parts = entry.key.split("/"), line = parts[0] as "team" | "personal", plugin = parts[1]!, field = parts.slice(3).join("/");
      const sample = sampleFor(option, field, entry);
      modulesWithCoverage.add(option.id);
      const files = legacyFilesFor(plugin, field, sample);
      const ids = [plugin];
      const teamFlag = option.for === "team" || option.when?.workspace === "team" ? true : line === "team";
      const d = setup(ids);
      for (const [path, text] of files) d.files.set(path, text);
      const person = teamFlag ? "gh-ada" : "me";
      const k = await openKernel([oneSettingModule(option)], teamFlag ? "team" : "solo", person);
      try {
        const src = await readSources(d.machine, ids);
        const guide = await k.world.finish(src.takeSettings(k.orbit.me));
        const label = entry.key + " -> " + option.id;
        if (option.id === "system.guide-note") {
          if (guide?.path !== sample.expected && guide?.path !== sample.raw) failures.push(label + ": localGuide=" + JSON.stringify(guide) + " expected " + JSON.stringify(sample.raw));
          continue;
        }
        if (option.id === "guard.private-folder") {
          if (k.orbit.me.explain(option).from !== "normal") failures.push(label + ": guard.private-folder must not be written from unverified protection.json on awake");
          continue;
        }
        const actual = k.orbit.me.explain(option).value;
        if (JSON.stringify(actual) !== JSON.stringify(sample.expected)) {
          failures.push(label + ": got " + JSON.stringify(actual) + " want " + JSON.stringify(sample.expected));
        } else if (JSON.stringify(actual) === JSON.stringify(option.normal)) {
          failures.push(label + ": stayed at default " + JSON.stringify(actual));
        }
      } finally { await k.close(); }
    }
  }
  assert.equal(seenKeys.length, allKeys.length);
  assert.ok(modulesWithCoverage.size >= 65, "settings from across modules covered, saw " + modulesWithCoverage.size);
  assert.equal(failures.length, 0, failures.length + " of " + seenKeys.length + " keys failed:\n" + failures.slice(0, 20).join("\n"));
});

test("AU-13: full team awake migrates settings across modules in one pass, keeps untouched newer choices and retries damaged ones atomically", { tags: ["transfer.plugin-takeover", "config.unified-settings"] }, async t => {
  const d = setup(teamIds);
  d.files.set(pluginsDir + "orbit-tweet-card/data.json", JSON.stringify({ settings: { width: 640, scheme: "dark", skipArchive: true, livePreview: false, readingView: true } }));
  d.files.set(pluginsDir + "orbit-comments/data.json", JSON.stringify({ margin: false, marginAutoFold: true, marginWidth: 340, showResolved: true }));
  d.files.set(pluginsDir + "orbit-diagrams/data.json", JSON.stringify({ theme: false, fit: false, fullView: true }));
  d.files.set(pluginsDir + "orbit-notify/data.json", JSON.stringify({ enabled: false, previews: true, foldMinutes: 90, kinds: { mention: false, task: false } }));
  d.files.set(pluginsDir + "orbit-identity/data.json", JSON.stringify({
    language: "zh", memberRoot: "People", weeklyFolder: "People/{name}/Weekly", remindersEnabled: false, autoAttributeNewNotes: false,
    textWidthDefault: 80, textWidthSlider: false, excludedFolders: ["Templates"],
  }));
  d.files.set(pluginsDir + "orbit-split-explorer/data.json", JSON.stringify({
    property: "team_section", moves: "device", rules: ["Docs/"], hiddenExtensions: ["PDF"], newestFirst: false, archive: "ArchiveOld", layout: "lists", splitActive: true,
  }));
  d.files.set(pluginsDir + "orbit-projects/data.json", JSON.stringify({ source: "gh", apiBase: "https://github.example.org/api/v3/" }));
  d.files.set(pluginsDir + "orbit-sync/data.json", JSON.stringify({ remoteHeadProbe: true }));
  d.files.set(pluginsDir + "orbit-sync/device.json", JSON.stringify({ branch: "team-sync", fetchSeconds: 45, gitBinary: "/usr/local/bin/git", letObsidianGit: true }));
  d.files.set(pluginsDir + "orbit-sync/config-state.json", JSON.stringify({ schema: 1, keepsAppearance: true, appearance: { cssTheme: "Custom" } }));
  d.files.set("Tools/obsidian/access.json", JSON.stringify({ schema: 1, enforce: true, rules: {} }));
  d.files.set("Tools/obsidian/protection.json", JSON.stringify({ schema: 1, privateFolder: "Private" }));
  d.files.set("Collaboration/team/scope.json", JSON.stringify({ version: 1, rosterSource: "Team/Roster.md", watchedFolders: ["Docs"], excludedFolders: ["Private"] }));
  d.files.set("Collaboration/team/team.json", JSON.stringify({ schema: 1, tieBreaker: "linwei" }));
  Object.assign(d.storage, obsidianLocal({ "orbit-tweet-card-offline": "true" }));
  const k = await openKernel(modules, "team", "gh-ada");
  t.after(() => k.close());
  await d.machine.save({});
  d.files.set(conf + "community-plugins.json", JSON.stringify(["outside", "orbit"]));
  await k.world.finish(d.awake(k.orbit.me));
  const me = k.orbit.me;
  const val = (id: string) => {
    const s = modules.flatMap(m => m.of.settings ?? []).find(one => one.id === id)!;
    return me.setting(s);
  };
  assert.equal(val("card.width"), 640);
  assert.equal(val("card.color-scheme"), "dark");
  assert.equal(val("card.show-in-archive"), false);
  assert.equal(val("card.show-in"), "reading");
  assert.equal(val("card.fetch-online"), false);
  assert.equal(val("comment.show-in-margin"), false);
  assert.equal(val("comment.collapse-margin"), true);
  assert.equal(val("comment.margin-width"), 340);
  assert.equal(val("comment.show-resolved"), true);
  assert.equal(val("diagram.orbit-theme"), false);
  assert.equal(val("diagram.fit-width"), false);
  assert.equal(val("diagram.full-size-button"), true);
  assert.equal(val("notify.system-banners"), "off");
  assert.equal(val("notify.group-minutes"), 90);
  assert.equal(val("notify.mentions"), false);
  assert.equal(val("notify.tasks"), false);
  assert.equal(val("ui.language"), "zh-CN");
  assert.equal(val("identity.member-folder"), "People");
  assert.equal(val("identity.weekly-folder"), "People/{name}/Weekly");
  assert.equal(val("calendar.reminders"), false);
  assert.equal(val("property.auto-author"), false);
  assert.equal(val("layout.text-width-default"), 1500);
  assert.deepEqual(val("layout.status-bar-entries"), ["Text width"]);
  assert.equal(val("split.section-property"), "team_section");
  assert.equal(val("split.default-move-scope"), "device");
  assert.deepEqual(val("split.device-rules"), ["Docs/"]);
  assert.deepEqual(val("split.hidden-extensions"), [".pdf"]);
  assert.equal(val("split.newest-first"), false);
  assert.equal(val("lifecycle.archive-folder"), "ArchiveOld");
  assert.equal(val("split.layout"), "lists");
  assert.equal(val("forge.auth-source"), "gh");
  assert.equal(val("forge.api-address"), "https://github.example.org/api/v3");
  assert.equal(val("git.ask-github-first"), true);
  assert.equal(val("git.branch"), "team-sync");
  assert.equal(val("git.check-interval"), 45);
  assert.equal(val("git.program"), "/usr/local/bin/git");
  assert.equal(val("git.runner"), "obsidian-git");
  assert.equal(val("config.keep-own-appearance"), true);
  assert.equal(val("access.enforce-rules"), true);
  const privateFolderSetting = modules.flatMap(m => m.of.settings ?? []).find(s => s.id === "guard.private-folder")!;
  assert.equal(me.explain(privateFolderSetting).from, "normal");
  assert.equal(val("identity.roster-note"), "Team/Roster.md");
  assert.deepEqual(val("document.watched-folders"), ["Docs"]);
  const excluded = val("document.excluded-folders") as readonly string[];
  assert.ok(excluded.includes("Templates") && excluded.includes("Private"), JSON.stringify(excluded));
  assert.equal(val("decision.tie-breaker"), "gh-linwei");
});

test("AU-13: personal PDF and Personal settings and localStorage overrides are carried over without replacing user choices", { tags: ["transfer.plugin-takeover", "config.unified-settings"] }, async t => {
  const ids = [...new Set([...personalIds, "orbit-pdf", "orbit-tweet-card"])];
  const d = setup(ids);
  d.files.set(pluginsDir + "orbit-pdf/data.json", JSON.stringify({ replaceBuiltin: false, customCss: "h1 { color: red }" }));
  d.files.set(pluginsDir + "orbit-personal/data.json", JSON.stringify({ comments: { marginWidth: 360, margin: false }, remindersEnabled: false, textWidthSlider: false, language: "en" }));
  d.files.set(pluginsDir + "orbit-tweet-card/data.json", JSON.stringify({ settings: { width: 720 } }));
  Object.assign(d.storage, obsidianLocal({ "orbit-text-width": 60, "orbit-cards-offline": true }));
  const k = await openKernel(modules, "solo", "me");
  t.after(() => k.close());
  await d.machine.save({});
  d.files.set(conf + "community-plugins.json", JSON.stringify(["outside", "orbit"]));
  const cardWidthOpt = modules.flatMap(m => m.of.settings ?? []).find(s => s.id === "card.width")!;
  await k.world.finish(k.orbit.me.call(updateSettings, { for: "device", set: { [cardWidthOpt.id]: 500 } }));
  await k.world.finish(d.awake(k.orbit.me));
  const val = (id: string) => k.orbit.me.setting(modules.flatMap(m => m.of.settings ?? []).find(s => s.id === id)!);
  assert.equal(val("export.replace-builtin-pdf"), false);
  assert.equal(val("export.pdf-custom-css"), "h1 { color: red }");
  assert.equal(val("comment.margin-width"), 360);
  assert.equal(val("comment.show-in-margin"), false);
  assert.equal(val("calendar.reminders"), false);
  assert.deepEqual(val("layout.status-bar-entries"), ["Text width"]);
  assert.equal(val("ui.language"), "en");
  assert.equal(val("layout.text-width-default"), 1300);
  assert.equal(val("card.fetch-online"), false);
  assert.equal(val("card.width"), 500);
});

test("AU-13: an invalid value in a newly covered setting refuses unreadably before any setting is written and retries after repair", { tags: ["transfer.plugin-takeover", "config.unified-settings"] }, async t => {
  const d = setup(teamIds);
  d.files.set(pluginsDir + "orbit-notify/data.json", JSON.stringify({ foldMinutes: 75 }));
  d.files.set(pluginsDir + "orbit-diagrams/data.json", JSON.stringify({ theme: false }));
  d.files.set(pluginsDir + "orbit-comments/data.json", JSON.stringify({ marginWidth: 9999 }));
  const k = await openKernel(modules, "team", "gh-ada");
  t.after(() => k.close());
  d.files.set(conf + "community-plugins.json", JSON.stringify(["outside", "orbit"]));
  await assert.rejects(k.world.finish(d.awake(k.orbit.me)), { code: "unreadable" });
  assert.equal((await d.machine.saved())?.sources, undefined);
  const find = (id: string) => modules.flatMap(m => m.of.settings ?? []).find(s => s.id === id)!;
  assert.equal(k.orbit.me.explain(find("notify.group-minutes")).from, "normal");
  assert.equal(k.orbit.me.explain(find("diagram.orbit-theme")).from, "normal");
  assert.equal(k.orbit.me.explain(find("comment.margin-width")).from, "normal");
  d.files.set(pluginsDir + "orbit-comments/data.json", JSON.stringify({ marginWidth: 360 }));
  await k.world.finish(d.awake(k.orbit.me));
  assert.equal(k.orbit.me.setting(find("notify.group-minutes")), 75);
  assert.equal(k.orbit.me.setting(find("diagram.orbit-theme")), false);
  assert.equal(k.orbit.me.setting(find("comment.margin-width")), 360);
});
