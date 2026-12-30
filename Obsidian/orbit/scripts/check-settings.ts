import { isEntryPoint } from "./entry.ts";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import type { Setting } from "../src/kernel/index.ts";
import { FINDS } from "../src/modules/config/finds.ts";
import { PAGES } from "../src/modules/config/pages.ts";
import { checkSettingWords } from "./registry/language.ts";
import { declared, installed, rowOf, testedFeatures } from "./settings/all.ts";
import { speaksOf } from "../src/modules/config/speaks.ts";

export interface RegisterSetting {
  readonly id: string;
  readonly feature: string;
  readonly for: "team" | "person" | "device";
  readonly level: "main" | "advanced";
  readonly agent?: "may" | "asks";
  readonly waits?: string;
  readonly type: {
    readonly nullable?: boolean;
    readonly kind: "flag" | "whole" | "text" | "one" | "list" | "folder-templates";
    readonly min?: number;
    readonly max?: number;
    readonly step?: number;
    readonly unit?: { readonly zh: string; readonly en: string };
    readonly placeholder?: { readonly zh: string; readonly en: string };
    readonly multiline?: boolean;
    readonly options?: Readonly<Record<string, { readonly zh: string; readonly en: string }>>;
    readonly of?: RegisterSetting["type"];
    readonly names?: RegisterSetting["type"];
  };
  readonly normal: unknown;
  readonly name: { readonly zh: string; readonly en: string };
  readonly what: { readonly zh: string; readonly en: string };
  readonly short?: { readonly zh: string; readonly en: string };
  readonly says: Readonly<Record<string, { readonly zh: string; readonly en: string }>>;
  readonly words: readonly { readonly zh: string; readonly en: string }[];
  readonly when?: Readonly<Record<string, unknown>>;
  readonly optionWhen?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly optionWhat?: Readonly<Record<string, { readonly zh: string; readonly en: string }>>;
  readonly replaces: readonly { readonly edition: string; readonly plugin: string; readonly key: string }[];
  readonly fromOld?: string;
  readonly page: string;
  readonly group: string;
  readonly why?: string;
  readonly does?: string;
  readonly restarts?: boolean;
  readonly first?: number;
}

export interface CheckOptions {
  readonly dataDir?: string;
  readonly teamRoot?: string;
  readonly personalRoot?: string;
  readonly overrides?: {
    readonly declared?: readonly Setting[];
    readonly tested?: ReadonlySet<string>;
    readonly register?: readonly { readonly data: RegisterSetting; readonly num: number }[];
    readonly pages?: readonly any[];
    readonly dropped?: readonly Record<string, string>[];
    readonly finds?: readonly any[];
    readonly commands?: readonly any[];
    readonly parts?: readonly any[];
  };
  readonly checkSources?: boolean;
}

export interface CheckResult {
  readonly errors: readonly string[];
  readonly summary: {
    readonly settings: number;
    readonly main: number;
    readonly advanced: number;
    readonly sentences: number;
    readonly pages: number;
    readonly finds: number;
    readonly commands: number;
    readonly teamSourceKeys: number;
    readonly personalChecked: boolean;
  };
}

const DEFAULT_DATA_DIR = path.resolve(import.meta.dirname, "settings");
const DEFAULT_TEAM_ROOT = path.resolve(import.meta.dirname, "../..");

const SURVEY_FORBIDDEN = [
  "expectedHeads", "sync.json", "data.json", "cache.json", "scope.set", "access.json",
  "team.json", "local.json", "projects.json", "scope.json", "signers-pin.json", "config-state.json",
  "noreply", "merge=union", ".gitattributes", ".split-explorer", "0.0.6", "localStorage",
  "frontmatter", "Front matter", "ETag", "SHA256",
];

const NEVER_TEAM_LOCKED = new Set([
  "ui.language", "notify.system-banners", "notify.banner-preview", "notify.kinds",
  "calendar.reminders", "notify.open-in", "layout.text-width-default", "layout.text-width-slider",
  "config.keep-own-appearance", "card.fetch-online", "export.replace-builtin-pdf",
  "comment.show-in-margin", "comment.collapse-margin", "comment.margin-width",
]);

const LONG = "团队/进展汇报/周报/{name}/2026 年第四季度的完整记录与附件";
const TEXTS: Record<string, readonly string[]> = {
  "git.branch": ["main"],
  "git.program": ["/opt/homebrew/bin/git"],
  "split.section-property": ["workspace"],
  "forge.api-address": ["https://github.example.org/api/v3"],
  "decision.tie-breaker": ["林澈"],
  "alphaino.instructions": ["先说结论。"],
  "export.pdf-custom-css": ["h1 { color: black }"],
};
const ITEMS: Record<string, readonly string[]> = {
  "split.hidden-extensions": [".canvas", ".excalidraw.md", ".base", ".json"],
  "split.hidden-exceptions": ["!node_modules", "/.github", "!.venv"],
  "split.device-rules": ["AGENTS.md", "CLAUDE.md", "!Guides/AGENTS.md"],
  "layout.status-bar-entries": ["正文宽度", "同步状态", "待办"],
  "agent.program-paths": ["Codex", "Claude Code", "Pi"],
};
const FOLDERS = ["产品与研发/Orbit in Obsidian/设计稿与会议记录", "Templates", "Attachments", "Tools"];
const NAMES = /^(Orbit|Obsidian|Git|GitHub|English|Simplified|Live|Reading|Agent|Human|AlphainO|Templates|Attachments|Archive)\b/;
const VALID_REASON_RE = /^(?:dead|decided-by-program|state-not-setting|view-or-dialog-memory|remembered-instead|record-not-setting|merged-into:[a-z0-9.-]+)$/;

export function writeSentence(text: string, value: unknown, mod = "⌘"): string {
  const items = Array.isArray(value) ? value : value && typeof value === "object" ? Object.keys(value) : [value];
  return text.replaceAll("<mod>", mod).replace(/<(n|more|first|text)(?:\|([^|>]*)\|([^>]*))?>/g, (_, part, one, many) => {
    const said = part === "first" ? items[0] : part === "more" ? items.length - 1 : value && typeof value === "object" ? items.length : value;
    return one === undefined ? String(said) : `${said} ${said === 1 ? one : many}`;
  });
}

function parseJsonl<T = any>(filePath: string, fail: (msg: string) => void): { data: T; num: number }[] {
  const result: { data: T; num: number }[] = [];
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    try {
      result.push({ data: JSON.parse(line) as T, num: i + 1 });
    } catch (error) {
      fail(`${path.basename(filePath)}:${i + 1}: invalid JSON: ${(error as Error).message}`);
    }
  }
  return result;
}

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ",") { row.push(cell); cell = ""; }
      else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else if (ch !== "\r") cell += ch;
    }
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  const [header = [], ...body] = rows;
  return body.filter(r => r.some(c => c.trim())).map((r, idx) => {
    const obj: Record<string, string> = { _line: String(idx + 2) };
    header.forEach((h, i) => { obj[h.trim()] = (r[i] ?? "").trim(); });
    return obj;
  });
}

function extractObjectKeys(src: string, label: string, regex: RegExp, sandbox: Record<string, unknown> = {}): string[] {
  const m = src.match(regex);
  if (!m) throw new Error(`Pattern ${regex} not found in ${label}`);
  const obj = vm.runInNewContext(`(${m[1]})`, sandbox) as Record<string, unknown>;
  return Object.keys(obj);
}

function assertSrcHas(src: string, label: string, needle: string): void {
  if (!src.includes(needle)) throw new Error(`Expected ${JSON.stringify(needle)} in ${label}`);
}

function readGitFile(repoDir: string, ref: string, filePath: string): string | null {
  try {
    return execFileSync("git", ["-C", repoDir, "show", `${ref}:${filePath}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

function collectSourceKeys(teamRoot: string, personalRoot?: string): { keys: { edition: string; plugin: string; key: string }[]; personalChecked: boolean } {
  const found: { edition: string; plugin: string; key: string }[] = [];
  const add = (edition: string, plugin: string, keys: readonly string[]) => {
    for (const key of keys) found.push({ edition, plugin, key });
  };
  const readTeam = (rel: string) => fs.readFileSync(path.join(teamRoot, rel), "utf8");

  if (fs.existsSync(path.join(teamRoot, "orbit-identity/src/plugin.js"))) {
    const idPlugin = readTeam("orbit-identity/src/plugin.js");
    const twKeys = extractObjectKeys(idPlugin, "orbit-identity/src/plugin.js", /const TEXT_WIDTH_DEFAULTS = Object\.freeze\((\{[\s\S]*?\})\);/);
    const idKeys = extractObjectKeys(idPlugin, "orbit-identity/src/plugin.js", /const DEFAULT_SETTINGS = Object\.freeze\((\{[\s\S]*?\})\);/, {
      DEFAULT_MEMBER_ROOT: "团队/成员与分工",
      DEFAULT_WEEKLY_FOLDER: "团队/进展汇报/周报/{name}",
      TEXT_WIDTH_DEFAULTS: Object.fromEntries(twKeys.map(k => [k, 0])),
    });
    add("team", "orbit-identity", idKeys);
    const coreConst = readTeam("orbit-core/collab/core-constants.js");
    assertSrcHas(coreConst, "core-constants.js", "tieBreaker:");
    assertSrcHas(coreConst, "core-constants.js", "decisionFormat:");
    add("team", "orbit-identity", ["tieBreaker", "decisionFormat"]);
    assertSrcHas(readTeam("orbit-identity/src/access.js"), "access.js", "enforce: false");
    assertSrcHas(readTeam("orbit-identity/src/settings-tab.js"), "settings-tab.js", 'setName(t("Store layout"))');
    add("team", "orbit-identity", ["access.enforce", "storeLayout"]);

    const syncPlugin = readTeam("orbit-sync/src/plugin.js");
    add("team", "orbit-sync", extractObjectKeys(syncPlugin, "orbit-sync/src/plugin.js", /const DEFAULTS = (\{[\s\S]*?\});/));
    add("team", "orbit-sync", extractObjectKeys(syncPlugin, "orbit-sync/src/plugin.js", /const TEAM_DEFAULTS = Object\.freeze\((\{[\s\S]*?\})\);/));
    const cfgSync = readTeam("orbit-sync/src/config-sync.js");
    assertSrcHas(cfgSync, "config-sync.js", "this.keepsAppearance");
    assertSrcHas(cfgSync, "config-sync.js", "this.signersPin");
    assertSrcHas(cfgSync, "config-sync.js", "value.privateFolder");
    add("team", "orbit-sync", ["protection.privateFolder"]);
    const cfgPolicy = readTeam("orbit-sync/src/config-policy.js");
    for (const field of ["e.policy", "e.keys", "e.local", "e.defaults", "raw.startup"]) assertSrcHas(cfgPolicy, "config-policy.js", field);
    add("team", "orbit-sync", [
      "keepsAppearance", "signersPin",
      "sync.json:plugins.*.policy", "sync.json:plugins.*.keys",
      "sync.json:plugins.*.local", "sync.json:plugins.*.defaults", "sync.json:startup",
    ]);

    const notifSrc = readTeam("orbit-core/collab/notifications.js");
    const kindsMatch = notifSrc.match(/const KINDS = Object\.freeze\((\[[^\]]+\])\)/);
    const kinds = vm.runInNewContext(kindsMatch![1]!) as string[];
    const initMatch = notifSrc.match(/const initialState = \(\) => \((\{[\s\S]*?\})\);/);
    const initObj = vm.runInNewContext(`(${initMatch![1]})`, { KINDS: kinds }) as Record<string, unknown>;
    for (const k of Object.keys(initObj)) {
      if (k === "kinds") add("team", "orbit-notify", kinds.map(x => `kinds.${x}`));
      else add("team", "orbit-notify", [k]);
    }
    const notifPlugin = readTeam("orbit-notify/src/plugin.js");
    for (const k of ["check", "openIn", "bulletinOnStart"]) assertSrcHas(notifPlugin, "orbit-notify/src/plugin.js", `val?.${k}`);
    add("team", "orbit-notify", ["check", "openIn", "bulletinOnStart"]);

    add("team", "orbit-comments", extractObjectKeys(readTeam("orbit-core/comments/plugin-core.js"), "plugin-core.js", /const DEFAULT_SETTINGS = Object\.freeze\((\{[\s\S]*?\})\);/));

    const splitCoreKeys = extractObjectKeys(readTeam("orbit-core/split-explorer/settings-core.js"), "settings-core.js", /const CORE_DEFAULTS = Object\.freeze\((\{[\s\S]*?\})\);/, { AGENT: "agent" });
    assertSrcHas(readTeam("orbit-core/split-explorer/constants.js"), "constants.js", "SPLIT_OFF_KEY: 'split-explorer-off'");
    const splitTeamExtra = extractObjectKeys(readTeam("split-explorer/src/collab/policy.js"), "policy.js", /const DEFAULTS = Object\.freeze\((\{[^}]+\})\);/, { CORE_DEFAULTS: {} });
    add("team", "orbit-split-explorer", [...splitCoreKeys, ...splitTeamExtra]);
    add("personal", "orbit-split-explorer", [...splitCoreKeys]);

    add("team", "orbit-projects", extractObjectKeys(readTeam("orbit-projects/src/settings.js"), "orbit-projects/src/settings.js", /const DEFAULT_SETTINGS = Object\.freeze\((\{[\s\S]*?\})\);/, { DEFAULT_BASE: "https://api.github.com" }));
    assertSrcHas(readTeam("orbit-projects/src/bindings.js"), "bindings.js", 'const FILE = "projects.json"');
    add("team", "orbit-projects", ["projects.json"]);

    add("team", "orbit-diagrams", extractObjectKeys(readTeam("diagrams/src/plugin.js"), "diagrams/src/plugin.js", /const DEFAULTS = Object\.freeze\((\{[\s\S]*?\})\);/));
    add("team", "orbit-tweet-card", extractObjectKeys(readTeam("tweet-card/src/settings.js"), "tweet-card/src/settings.js", /const DEFAULTS = Object\.freeze\((\{[\s\S]*?\})\);/));
    assertSrcHas(readTeam("tweet-card/src/plugin.js"), "tweet-card/src/plugin.js", "OFFLINE_KEY = 'orbit-tweet-card-offline'");
    add("team", "orbit-tweet-card", ["offline"]);

    const boardOpts = readTeam("orbit-board/src/view-options.js");
    const tdMatch = boardOpts.match(/teamData\(\) \{[\s\S]*?return \{([\s\S]*?)\};\s*\}/);
    const teamBoardKeys: string[] = [];
    for (const line of tdMatch![1]!.split("\n")) {
      const spread = line.match(/\.\.\.\([^?]+\?\s*\{\s*([a-zA-Z0-9_]+)\s*:/);
      if (spread) { teamBoardKeys.push(spread[1]!); continue; }
      const prop = line.match(/^\s*([a-zA-Z0-9_]+)\s*(?::|,)/);
      if (prop) teamBoardKeys.push(prop[1]!);
    }
    assertSrcHas(boardOpts, "view-options.js", "v.projectRoot");
    add("team", "orbit-board", [...teamBoardKeys, "projectRoot"]);
    const scopeKeys = extractObjectKeys(readTeam("orbit-core/collab/markdown.js"), "markdown.js", /const DEFAULT_SCOPE = Object\.freeze\((\{[\s\S]*?\})\);/).filter(k => k !== "version");
    add("team", "orbit-board", scopeKeys.map(k => `scope.${k}`));
  }

  const repoDir = path.resolve(teamRoot, "..");
  const readPers = (rel: string): string | null => {
    if (personalRoot && fs.existsSync(path.join(personalRoot, rel))) return fs.readFileSync(path.join(personalRoot, rel), "utf8");
    return readGitFile(repoDir, "orbit-personal", `Obsidian/orbit-personal/${rel}`);
  };

  const persPlugin = readPers("plugins/orbit-personal/src/plugin.js");
  const persScopeKeys = persPlugin
    ? extractObjectKeys(readPers("plugins/orbit-personal/src/workspace.js")!, "workspace.js", /const DEFAULT_SCOPE = Object\.freeze\((\{[\s\S]*?\})\);/).filter(k => k !== "schema")
    : ["watchedFolders", "excludedFolders"];
  add("personal", "orbit-personal", [
    "language", "remindersEnabled", "textWidthSlider", "textWidthDefault", "textWidthSliderLength", "guide",
    "comments.margin", "comments.marginAutoFold", "comments.marginWidth", "comments.showResolved",
    ...persScopeKeys.map(k => `scope.${k}`),
  ]);
  add("personal", "orbit-notify", ["schema", "enabled", "previews", "kinds.review", "kinds.agent", "openIn"]);
  add("personal", "orbit-board", ["projectRoot", "view.todos", "view.choiceScope", "view.waiting"]);
  if (persPlugin) {
    for (const k of ["language", "remindersEnabled", "textWidthSlider", "textWidthDefault", "textWidthSliderLength", "guide", "margin", "marginAutoFold", "marginWidth"]) {
      assertSrcHas(persPlugin, "orbit-personal/src/plugin.js", k);
    }
    assertSrcHas(readPers("plugins/orbit-personal/src/comment-interface.js")!, "comment-interface.js", "orbit-personal-comments-show-resolved");
    add("personal", "orbit-pdf", extractObjectKeys(readPers("plugins/orbit-pdf/src/print-document.js")!, "print-document.js", /const DEFAULT_SETTINGS = (\{[\s\S]*?\});/));
    const persNotifTodos = readPers("plugins/orbit-notify/src/todos.js")!;
    for (const k of ["schema", "enabled", "previews", "review", "agent"]) assertSrcHas(persNotifTodos, "todos.js", k);
    assertSrcHas(readPers("plugins/orbit-notify/src/plugin.js")!, "orbit-notify/src/plugin.js", "v?.openIn");
    add("personal", "orbit-diagrams", extractObjectKeys(readPers("plugins/orbit-diagrams/src/plugin.js")!, "orbit-diagrams/src/plugin.js", /DEFAULTS = Object\.freeze\((\{[\s\S]*?\})\);/));
    assertSrcHas(readPers("plugins/orbit-tweet-card/src/store.js")!, "orbit-tweet-card/src/store.js", 'OFFLINE_KEY = "orbit-cards-offline"');
    add("personal", "orbit-tweet-card", ["offline"]);
    assertSrcHas(readPers("plugins/orbit-board/src/plugin.js")!, "orbit-board/src/plugin.js", "?.projectRoot");
    const persBoardOpts = readPers("plugins/orbit-board/src/view-options.js")!;
    for (const k of ["todos:", "choiceScope:", "waiting:"]) assertSrcHas(persBoardOpts, "orbit-board/src/view-options.js", k);
  }

  return { keys: found, personalChecked: Boolean(persPlugin) };
}

export function valuesOf(s: RegisterSetting): [string, unknown][] {
  const t = s.type;
  if (t.kind === "flag") return [["on", true], ["off", false]];
  if (t.kind === "one") return Object.keys(t.options ?? {}).map(key => [key, key]);
  if (t.kind === "whole") return [...new Set([t.min ?? 0, s.normal as number, t.max ?? 0])].map(n => [n === 0 && s.says.none ? "none" : "some", n]);
  if (t.kind === "text") return [...(t.nullable ? [["undecided", null]] as [string, unknown][] : []), ...(s.says.none ? [["none", ""]] as [string, unknown][] : []), ...(TEXTS[s.id] ?? ["Archive", LONG]).map(x => ["some", x] as [string, unknown])];
  if (t.kind === "folder-templates") return [["none", {}], ["one", { Daily: "Day" }], ["some", { Daily: "Day", Meetings: "Meeting" }]];
  const items = ITEMS[s.id] ?? FOLDERS;
  return [["none", []], ["one", items.slice(0, 1)], ["some", items.slice(0, 2)], ["some", items]];
}

export function checkSettings(options: CheckOptions = {}): CheckResult {
  const dataDir = options.dataDir ?? DEFAULT_DATA_DIR;
  const teamRoot = options.teamRoot ?? DEFAULT_TEAM_ROOT;
  const errors: string[] = [];
  const fail = (msg: string) => { errors.push(msg); };

  const pending = options.overrides?.register
    ? [...options.overrides.register]
    : parseJsonl<RegisterSetting>(path.join(dataDir, "register.jsonl"), fail);
  const owners = options.overrides?.declared ?? declared, tested = options.overrides?.tested ?? testedFeatures();
  const register = [...pending];
  for (const setting of owners) {
    const ctx = `setting(${setting.id})`;
    if (!setting.type.check(setting.normal).ok) fail(`${ctx}: normal does not fit its type`);
    if (!setting.at && setting.order === undefined) continue;
    if (!setting.at || !Number.isFinite(setting.order)) fail(`${ctx}: give it a place (at) and order`);
    try { register.push({ data: rowOf(setting), num: 0 }); }
    catch (error) { fail(`${ctx}: ${String(error)}`); }
  }
  const owned = new Set(owners.map(setting => setting.id));
  for (const { data: row, num } of pending) {
    const ctx = `register.jsonl:${num} (${row.id})`;
    if (owned.has(row.id)) fail(`${ctx}: already declared; remove the row`);
    if (row.waits !== undefined && (typeof row.waits !== "string" || !row.waits.trim())) fail(`${ctx}: waits must name the missing part`);
    if (installed.has(row.id.split(".")[0]!) && tested.has(row.feature) && !row.waits && !owned.has(row.id)) {
      fail(`${ctx}: ${row.feature} has tests; declare its setting or name the missing part in waits`);
    }
  }
  const dropped = options.overrides?.dropped
    ? [...options.overrides.dropped]
    : parseCsv(fs.readFileSync(path.join(dataDir, "dropped.csv"), "utf8"));
  const pages: readonly any[] = options.overrides?.pages ?? PAGES;
  const words = parseJsonl(path.join(dataDir, "words.jsonl"), fail).map(x => x.data);
  const modules = new Set<string>(parseJsonl(path.join(dataDir, "modules.jsonl"), fail).map(x => x.data.id));
  const validFeatures = new Set<string>(JSON.parse(fs.readFileSync(path.join(dataDir, "features.json"), "utf8")) as string[]);
  const oldCommands = new Set<string>(JSON.parse(fs.readFileSync(path.join(dataDir, "old-commands.json"), "utf8")) as string[]);
  const finds: readonly any[] = options.overrides?.finds ?? FINDS;
  const parts = options.overrides?.parts
    ? [...options.overrides.parts]
    : parseJsonl(path.join(dataDir, "parts.jsonl"), fail).map(x => x.data);
  const commandRows = options.overrides?.commands
    ? [...options.overrides.commands]
    : parseJsonl(path.join(dataDir, "commands.jsonl"), fail).map(x => x.data);

  const groups = new Map<string, { page: any; group: any; used: boolean }>(
    pages.flatMap(page => (page.groups ?? []).map((group: any) => [`${page.id}/${group.id}`, { page, group, used: false }])),
  );

  const contractFile = path.resolve(import.meta.dirname, "../src/contracts/config.ts");
  if (fs.existsSync(contractFile)) {
    const src = fs.readFileSync(contractFile, "utf8");
    const match = src.match(/export const places = (\{[\s\S]*?\}) as const/);
    if (!match) {
      fail("contracts/config.ts: missing exported places object");
    } else {
      const places = vm.runInNewContext(`(${match[1]})`) as Record<string, readonly string[]>;
      const pageIdsFromFile = pages.map(p => p.id);
      const contractPageIds = Object.keys(places);
      if (JSON.stringify(pageIdsFromFile) !== JSON.stringify(contractPageIds)) {
        fail(`contracts/config.ts places keys (${contractPageIds.join(",")}) differ from pages.ts (${pageIdsFromFile.join(",")})`);
      }
      for (const page of pages) {
        const expected = places[page.id] ?? [];
        const actual = (page.groups ?? []).map((g: any) => g.id);
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          fail(`contracts/config.ts places[${page.id}] (${expected.join(",")}) differs from pages.ts (${actual.join(",")})`);
        }
      }
    }
  }

  const forbiddenZh: { term: string; use: string }[] = [];
  const forbiddenEn: { term: string; use: string }[] = [];
  for (const w of words) {
    for (const bad of w.not ?? []) {
      if (/[\u4e00-\u9fff]/.test(bad)) forbiddenZh.push({ term: bad, use: w.zh });
      else forbiddenEn.push({ term: bad, use: w.en });
    }
  }

  function checkForbidden(value: string, context: string): void {
    for (const bad of SURVEY_FORBIDDEN) {
      if (value.toLowerCase().includes(bad.toLowerCase())) {
        fail(`${context}: forbidden technical/internal word "${bad}" in ${JSON.stringify(value)}`);
      }
    }
    for (const { term, use } of forbiddenZh) {
      if (term === "库") {
        if (value.replaceAll("仓库", "").includes("库")) fail(`${context}: forbidden glossary term "库" (use "${use}") in ${JSON.stringify(value)}`);
        continue;
      }
      if (term === "文档") {
        if (value.replaceAll("Word 文档", "").includes("文档")) fail(`${context}: forbidden glossary term "文档" (use "${use}") in ${JSON.stringify(value)}`);
        continue;
      }
      if (term === "边栏") {
        if (value.replaceAll("侧边栏", "").includes("边栏")) fail(`${context}: forbidden glossary term "边栏" (use "${use}") in ${JSON.stringify(value)}`);
        continue;
      }
      if (value.includes(term)) fail(`${context}: forbidden glossary term "${term}" (use "${use}") in ${JSON.stringify(value)}`);
    }
    for (const { term, use } of forbiddenEn) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?<![A-Za-z0-9-])${escaped}(?![A-Za-z0-9-])`, "i");
      if (term.toLowerCase() === "document") {
        if (re.test(value.replace(/Word document/gi, ""))) fail(`${context}: forbidden glossary term "${term}" (use "${use}") in ${JSON.stringify(value)}`);
        continue;
      }
      if (re.test(value)) fail(`${context}: forbidden glossary term "${term}" (use "${use}") in ${JSON.stringify(value)}`);
    }
  }

  function checkValueMatchesType(val: unknown, type: RegisterSetting["type"] | undefined, ctx: string): void {
    if (!type || typeof type !== "object") { fail(`${ctx}: missing type`); return; }
    if (type.nullable && val === null) return;
    switch (type.kind) {
      case "flag":
        if (typeof val !== "boolean") fail(`${ctx}: normal must be boolean for flag`);
        break;
      case "whole":
        if (typeof val !== "number" || !Number.isInteger(val) || val < (type.min ?? -Infinity) || val > (type.max ?? Infinity)) {
          fail(`${ctx}: normal ${val} out of range [${type.min}, ${type.max}]`);
        }
        break;
      case "text":
        if (typeof val !== "string" || val.length > (type.max ?? Infinity)) fail(`${ctx}: normal text invalid or > max`);
        break;
      case "one":
        if (!type.options || typeof val !== "string" || !(val in type.options)) fail(`${ctx}: normal ${JSON.stringify(val)} not in options`);
        for (const [optKey, label] of Object.entries(type.options ?? {})) {
          if (!label?.zh?.trim() || !label?.en?.trim()) fail(`${ctx}: option "${optKey}" missing zh/en`);
          else {
            checkForbidden(label.zh, `${ctx} option[${optKey}].zh`);
            checkForbidden(label.en, `${ctx} option[${optKey}].en`);
          }
        }
        break;
      case "folder-templates":
        if (!val || typeof val !== "object" || Array.isArray(val) || Object.keys(val).length > (type.max ?? Infinity)) fail(`${ctx}: invalid folder mappings`);
        else for (const [folder, entry] of Object.entries(val)) {
          checkValueMatchesType(folder, type.names, `${ctx} folder`);
          checkValueMatchesType(entry, type.of, `${ctx}.${folder}`);
        }
        break;
      case "list":
        if (!Array.isArray(val) || val.length > (type.max ?? Infinity)) fail(`${ctx}: normal list invalid or > max`);
        else for (const item of val) checkValueMatchesType(item, type.of, `${ctx}[]`);
        break;
      default:
        fail(`${ctx}: unknown type.kind "${String((type as any).kind)}"`);
    }
  }

  const modulesWithFeatures = new Set([...validFeatures].map(id => id.split(".")[0]!));
  let sentenceCount = 0;

  function checkSentence(raw: string, value: unknown, language: "zh" | "en", at: string): void {
    const full = writeSentence(raw, value);
    const marks = raw.match(/\{[^{}]+\}/g) ?? [];
    if (marks.length !== 1) fail(`${at}: exactly one word is changed, found ${marks.length}`);
    const plain = full.replace(/\{([^{}]*(?:\{name\}[^{}]*)?)\}/, "$1");
    if (/<|>|undefined| {2}|\s[,;:]|\s\.(?!\w)/.test(plain)) fail(`${at}: reads badly: ${plain}`);
    if (language === "zh" ? !/。$/.test(plain) : !/^[A-Z].*\.$/.test(plain)) fail(`${at}: not a whole sentence: ${plain}`);
    if (language === "en" && marks[0] && raw.indexOf(marks[0]) > 0 && /^[A-Z]/.test(marks[0].slice(1)) && !NAMES.test(marks[0].slice(1))) {
      fail(`${at}: a capital within the sentence: ${marks[0]}`);
    }
    checkForbidden(raw.replace(/[{}]|<[^>]*>/g, ""), at);
  }

  function checkSentences(s: RegisterSetting, ctx: string): void {
    const says = s.says ?? {};
    const wanted = new Set(valuesOf(s).map(([key]) => key));
    if (s.type.kind === "text" && s.normal === "" && !says.none) fail(`${ctx}: empty at first, but no sentence says so`);
    for (const key of Object.keys(says)) if (!wanted.has(key)) fail(`${ctx}: says "${key}", which no value has`);
    for (const [key, value] of valuesOf(s)) {
      const entry = says[key];
      if (!entry?.zh || !entry?.en) { fail(`${ctx}: no sentence for "${key}"`); continue; }
      for (const language of ["zh", "en"] as const) {
        const at = `${ctx} says.${key}.${language}`;
        const raw = entry[language];
        checkSentence(raw, value, language, at);
        const computer = s.when?.device === "computer" && (language === "zh" ? /这台电脑/ : /\bthis computer\b/i).test(raw);
        if (s.for === "device" && !computer && !(language === "zh" ? /这台设备/ : /\bthis device\b/i).test(raw)) {
          fail(`${at}: holds on this device only and doesn't say so`);
        }
        sentenceCount += 1;
      }
    }
  }

  const seenIds = new Set<string>();
  const coveredByRegister = new Map<string, string>();

  for (const { data: s, num } of register) {
    const ctx = num ? `register.jsonl:${num} (${s.id || "?"})` : `setting(${s.id})`;
    checkSettingWords(s, ctx, fail);
    if (!s.id || !/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/.test(s.id)) fail(`${ctx}: invalid setting id`);
    if (seenIds.has(s.id)) fail(`${ctx}: duplicate setting id`);
    seenIds.add(s.id);

    const [mod, rest] = (s.id || "").split(".");
    if (!mod || !modules.has(mod)) fail(`${ctx}: unknown module "${mod}"`);
    if (s.type?.kind === "flag" && /^(disable|hide|no|skip|off)-/.test(rest || "")) {
      fail(`${ctx}: boolean switch must be named positively (got "${s.id}")`);
    }
    if (num && !validFeatures.has(s.feature) && mod && modulesWithFeatures.has(mod)) {
      fail(`${ctx}: unknown feature "${s.feature}"`);
    }
    if (!["team", "person", "device"].includes(s.for)) fail(`${ctx}: invalid for "${s.for}"`);
    if (NEVER_TEAM_LOCKED.has(s.id) && s.for === "team") fail(`${ctx}: personal/device choice must never be for:"team"`);
    if (!["main", "advanced"].includes(s.level)) fail(`${ctx}: invalid level "${s.level}"`);
    if (s.agent !== "may" && s.agent !== "asks") fail(`${ctx}: invalid agent "${String(s.agent)}"`);

    checkValueMatchesType(s.normal, s.type, ctx);

    for (const field of ["name", "what"] as const) {
      if (!s[field]?.zh?.trim() || !s[field]?.en?.trim()) {
        fail(`${ctx}: missing ${field}.zh or ${field}.en`);
      } else {
        checkForbidden(s[field].zh, `${ctx} ${field}.zh`);
        checkForbidden(s[field].en, `${ctx} ${field}.en`);
      }
    }
    if (s.name?.zh && [...s.name.zh].length > 14) fail(`${ctx}: name.zh exceeds 14 chars (${[...s.name.zh].length}): ${s.name.zh}`);
    if (s.name?.en && [...s.name.en].length > 32) fail(`${ctx}: name.en exceeds 32 chars (${[...s.name.en].length}): ${s.name.en}`);
    checkSentences(s, ctx);

    if (s.short) for (const val of Object.values(s.short)) checkForbidden(val, `${ctx} short`);
    if (s.type?.placeholder) {
      checkForbidden(s.type.placeholder.zh || "", `${ctx} placeholder.zh`);
      checkForbidden(s.type.placeholder.en || "", `${ctx} placeholder.en`);
    }
    if (s.type?.unit) {
      checkForbidden(s.type.unit.zh || "", `${ctx} unit.zh`);
      checkForbidden(s.type.unit.en || "", `${ctx} unit.en`);
    }
    if (!Array.isArray(s.words) || s.words.length === 0) fail(`${ctx}: words must be a non-empty array`);
    else for (const w of s.words) if (!w?.zh?.trim() || !w?.en?.trim()) fail(`${ctx}: words entry missing zh/en`);

    const place = groups.get(`${s.page}/${s.group}`);
    if (!place) fail(`${ctx}: no group "${s.page}/${s.group}" in pages.ts`);
    else {
      place.used = true;
      if (place.group.as === "lines" && s.page !== "team" && !s.short) fail(`${ctx}: stands in lines and has no short name`);
      if (place.group.level !== s.level) fail(`${ctx}: level ${s.level} in a group of level ${place.group.level}`);
      if (place.group.as === "checks" && s.type.kind !== "flag") fail(`${ctx}: a list of checks holds only switches`);
      const alone = s.when?.workspace !== "team" && place.page.when?.workspace !== "team";
      if (alone) {
        for (const entry of [s.name, s.what, ...s.words ?? [], ...Object.values(s.says ?? {})]) {
          if (/成员|团队|维护者/.test(entry.zh) || /\b(members?|team|maintainers?)\b/i.test(entry.en)) {
            fail(`${ctx}: somebody who works alone would read ${JSON.stringify(entry)}`);
          }
        }
      }
    }
    if (num && !s.why?.trim()) fail(`${ctx}: missing why`);
    if (num && !s.does?.trim()) fail(`${ctx}: missing does`);
    const enNoDomains = (s.what?.en || "").replace(/\b[a-z0-9-]+\.(?:com|org|io|md|docx)\b/gi, "DOMAIN");
    if (enNoDomains.split(/(?<=\S)[.!?]+(?=\s|$)/).filter(x => x.trim()).length > 3) fail(`${ctx}: what.en must be at most three sentences`);
    if ((s.what?.zh || "").split(/[。！？]+/).filter(x => x.trim()).length > 3) fail(`${ctx}: what.zh must be at most three sentences`);
    if (s.optionWhat !== undefined) {
      const known = Object.keys(s.type?.options ?? {}), told = Object.keys(s.optionWhat);
      if (known.length !== told.length || known.some(id => !s.optionWhat![id]?.zh.trim() || !s.optionWhat![id]?.en.trim())) fail(`${ctx}: optionWhat explains every option in both languages, or none`);
    }

    const validateWhen = (whenObj: Readonly<Record<string, unknown>>, label: string) => {
      const allowedWhen: Record<string, readonly string[]> = {
        workspace: ["solo", "team"],
        device: ["computer", "phone"],
        carrier: ["git", "obsidian-sync"],
        role: ["maintainer"],
      };
      for (const [wk, wv] of Object.entries(whenObj)) {
        if (wk === "module") {
          const modId = (wv as { id?: string } | null)?.id;
          if (!modId || !modules.has(modId)) fail(`${ctx}: invalid ${label}.module`);
        } else if (!(wk in allowedWhen) || typeof wv !== "string" || !allowedWhen[wk]!.includes(wv)) {
          fail(`${ctx}: invalid ${label}.${wk}=${JSON.stringify(wv)}`);
        }
      }
    };
    if (s.when !== undefined) validateWhen(s.when, "when");
    if (s.optionWhen !== undefined) {
      if (s.type?.kind !== "one") fail(`${ctx}: optionWhen is only valid for kind:"one"`);
      else {
        for (const [optKey, cond] of Object.entries(s.optionWhen)) {
          if (!(optKey in (s.type.options ?? {}))) fail(`${ctx}: optionWhen references unknown option "${optKey}"`);
          else validateWhen(cond, `optionWhen.${optKey}`);
        }
      }
    }
    if (s.id === "sync.method") {
      for (const gitOpt of ["git", "both"]) {
        if (s.optionWhen?.[gitOpt]?.device !== "computer") {
          fail(`${ctx}: sync.method option "${gitOpt}" must require device:"computer" so Git is not offered on phone`);
        }
      }
    }

    if (!Array.isArray(s.replaces)) fail(`${ctx}: replaces must be an array`);
    if (num && s.replaces?.length > 0 && !s.fromOld?.trim()) fail(`${ctx}: replaces is non-empty so fromOld is required`);
    for (const r of s.replaces ?? []) {
      const eds = r.edition === "both" ? ["team", "personal"] : [r.edition];
      for (const ed of eds) {
        const k = `${ed}|${r.plugin}|${r.key}`;
        if (coveredByRegister.has(k)) fail(`${ctx}: old key ${k} already claimed by ${coveredByRegister.get(k)}`);
        coveredByRegister.set(k, s.id);
      }
    }
  }

  const coveredByDropped = new Map<string, string>();
  for (const row of dropped) {
    const ctx = `dropped.csv:${row._line} (${row.plugin}/${row.key})`;
    if (!["team", "personal", "both"].includes(row.edition ?? "")) fail(`${ctx}: invalid edition "${row.edition}"`);
    if (!VALID_REASON_RE.test(row.reason ?? "")) fail(`${ctx}: invalid reason "${row.reason}"`);
    if (!row.old_value_fate) fail(`${ctx}: missing old_value_fate`);
    if (!row.source) fail(`${ctx}: missing source`);
    if (row.reason === "remembered-instead" && !/once/.test(row.old_value_fate ?? "")) fail(`${ctx}: remembered instead, but what happens once to the old value?`);
    const eds = row.edition === "both" ? ["team", "personal"] : [row.edition!];
    for (const ed of eds) {
      const k = `${ed}|${row.plugin}|${row.key}`;
      if (coveredByDropped.has(k)) fail(`${ctx}: duplicate dropped key ${k}`);
      if (coveredByRegister.has(k)) fail(`${ctx}: old key ${k} is in BOTH register.jsonl (${coveredByRegister.get(k)}) and dropped.csv`);
      coveredByDropped.set(k, row.reason!);
    }
  }

  let teamSourceKeys = 0;
  let personalChecked = false;
  if (options.checkSources !== false) {
    const collected = collectSourceKeys(teamRoot, options.personalRoot ?? process.env.ORBIT_PERSONAL_SOURCE);
    personalChecked = collected.personalChecked;
    const sourceSet = new Set<string>();
    for (const { edition, plugin, key } of collected.keys) {
      if (edition === "team") teamSourceKeys += 1;
      const k = `${edition}|${plugin}|${key}`;
      sourceSet.add(k);
      if (!coveredByRegister.has(k) && !coveredByDropped.has(k)) fail(`UNACCOUNTED source key: ${k}`);
    }
    for (const edition of ["personal", "team"]) {
      const registry = path.resolve(import.meta.dirname, "../registry", `released-${edition}.txt`);
      for (const line of fs.readFileSync(registry, "utf8").split(/\r?\n/)) {
        const match = /^(team|personal)\/([^/]+)\/setting\/(.+)$/.exec(line);
        if (match) sourceSet.add(`${match[1]}|${match[2]}|${match[3]}`);
      }
    }
    for (const k of [...coveredByRegister.keys(), ...coveredByDropped.keys()]) {
      if (!sourceSet.has(k)) fail(`GHOST key not found in source repos or release registries: ${k}`);
    }
  }

  for (const part of parts) {
    checkSettingWords(part, `parts.jsonl (${part.id})`, fail);
    const ctx = `parts.jsonl (${part.id})`, place = groups.get(`${part.page}/${part.group}`);
    if (!place?.group.parts?.some((one: any) => one.part === part.id)) fail(`${ctx}: pages.ts doesn't have it in ${part.page}/${part.group}`);
    for (const field of ["why", "does"]) if (!part[field]?.trim()) fail(`${ctx}: missing ${field}`);
    const alone = place?.page.when?.workspace !== "team";
    for (const [key, entry] of Object.entries<any>({ name: part.name, ...part.what && { what: part.what }, ...part.options, ...part.says, ...part.captions, ...part.notes })) for (const language of ["zh", "en"] as const) {
      const at = `${ctx} ${key}.${language}`;
      if (!entry?.[language]?.trim()) { fail(`${at}: missing`); continue; }
      checkForbidden(entry[language].replace(/[{}]|<[^>]*>/g, ""), at);
      if (alone && (language === "zh" ? /成员|团队|维护者/ : /\b(members?|team|maintainers?)\b/i).test(entry[language])) fail(`${at}: somebody who works alone would read ${JSON.stringify(entry[language])}`);
    }
    for (const [key, entry] of Object.entries<any>(part.says)) for (const language of ["zh", "en"] as const) checkSentence(entry[language] ?? "", "Minimal", language, `${ctx} says.${key}.${language}`);
  }

  for (const [at, { group, used }] of groups) if (!used && !group.parts) fail(`pages.ts: nothing stands in ${at}`);
  const settingsById = new Map(register.map(x => [x.data.id, x.data]));
  for (const page of pages) {
    checkSettingWords(page, `pages.jsonl (${page.id})`, fail);
    if ((page.groups ?? []).some((g: any) => g.level === "advanced") !== Boolean(page.advanced?.length)) {
      fail(`pages.ts: ${page.id} doesn't say what waits in Advanced`);
    }
    for (const entry of [page.name, ...page.what, ...page.advanced ?? [], ...(page.groups ?? []).map((g: any) => g.name)].filter(Boolean)) {
      checkForbidden(entry.zh, `pages.ts ${page.id}`);
      checkForbidden(entry.en, `pages.ts ${page.id}`);
    }
    const idsOf = (groups: readonly any[]) => [...register.filter(x => x.data.page === page.id && groups.some(g => g.id === x.data.group)).map(x => x.data.id), ...groups.flatMap(g => (g.parts ?? []).map((one: any) => one.part))];
    const main = (page.groups ?? []).filter((g: any) => g.level === "main"), rest = (page.groups ?? []).filter((g: any) => g.level === "advanced");
    for (const [where, topics, ids] of [["its line", page.what, [...page.parts ?? [], ...idsOf(main.length ? main : rest)]], ["Advanced", page.advanced ?? [], idsOf(rest)]] as const) {
      for (const id of ids) if (!topics.some((topic: any) => speaksOf(topic, id))) fail(`pages.ts: ${where} of ${page.id} doesn't speak of ${id}`);
    }
    const everything = [...page.parts ?? [], ...idsOf(page.groups ?? [])];
    for (const topic of [...page.what, ...page.advanced ?? []]) if (!everything.some(id => speaksOf(topic, id))) fail(`pages.ts: ${page.id} speaks of ${topic.en}, which isn't on it`);
    const partsHere = [...(page.parts ?? []), ...(page.groups ?? []).flatMap((g: any) => (g.parts ?? []).map((one: any) => one.part))];
    if (page.tells && settingsById.get(page.tells)?.page !== page.id && !partsHere.includes(page.tells)) {
      fail(`pages.ts: ${page.id} tells ${page.tells}, which isn't on it`);
    }
    for (const group of page.groups ?? []) {
      for (const { part, after } of group.parts ?? []) {
        if (after !== undefined && after !== "ui.look" && after !== "identity.workspace" && !settingsById.has(after)) {
          fail(`pages.ts: ${part} after ${after}, which is no setting`);
        }
      }
    }
  }

  const commandIds = new Set<string>(commandRows.filter(x => x.id).map(x => x.id));
  const everyValue = (s: RegisterSetting): readonly unknown[] | null => s.type.kind === "flag" ? [true, false] : s.type.kind === "one" ? Object.keys(s.type.options ?? {}) : null;
  for (const f of finds) {
    const ctx = `finds.ts (${f.id})`;
    for (const entry of f.kind === "moved" ? [f.name, f.now] : [f.says, ...(f.causes ?? []).flatMap((c: any) => [c.says, c.fix, c.looks]).filter(Boolean)]) {
      checkForbidden(entry.zh, ctx);
      checkForbidden(entry.en, ctx);
    }
    if (f.opens && !commandIds.has(f.opens)) fail(`${ctx}: opens ${f.opens}, which is no command`);
    for (const cause of f.causes ?? []) {
      if (cause.off && !modules.has(cause.off)) fail(`${ctx}: unknown module ${cause.off}`);
      if (!cause.setting) continue;
      const s = settingsById.get(cause.setting);
      const possible = s ? everyValue(s) : null;
      if (!s) { fail(`${ctx}: unknown setting ${cause.setting}`); continue; }
      if (possible && !(Array.isArray(cause.is) && cause.is.every((v: unknown) => possible.includes(v as any)))) {
        fail(`${ctx}: ${cause.setting} never is ${JSON.stringify(cause.is)}`);
      }
      if (possible && cause.to !== null && (!possible.includes(cause.to) || cause.is.includes(cause.to))) {
        fail(`${ctx}: setting ${cause.setting} to ${JSON.stringify(cause.to)} doesn't help`);
      }
    }
  }

  const answered = new Map<string, string>();
  for (const row of commandRows) {
    const ctx = `commands.jsonl (${row.id ?? row.old})`;
    for (const entry of [row.name, row.says].filter(Boolean)) {
      checkForbidden(entry.zh, ctx);
      checkForbidden(entry.en, ctx);
    }
    if (row.id && !modules.has(row.id.split(".")[0])) fail(`${ctx}: unknown module`);
    for (const old of row.id ? row.replaces ?? [] : [row.old]) {
      if (!oldCommands.has(old)) fail(`${ctx}: ${old} was never a command`);
      if (answered.has(old)) fail(`${ctx}: ${old} is answered twice`);
      answered.set(old, ctx);
    }
  }
  for (const old of oldCommands) if (!answered.has(old)) fail(`UNANSWERED command: ${old}`);
  const cmdNames = new Set<string>();
  for (const row of commandRows.filter(x => x.id)) {
    for (const language of ["zh", "en"] as const) {
      const name = `${language} ${row.name[language]}`;
      if (cmdNames.has(name)) fail(`commands.jsonl: two commands are called ${name}`);
      cmdNames.add(name);
    }
  }

  const mainByPage = new Map<string, number>();
  for (const [at, { page, group }] of groups) {
    const n = register.filter(x => x.data.level === "main" && `${x.data.page}/${x.data.group}` === at).length;
    if (n) mainByPage.set(page.id, (mainByPage.get(page.id) ?? 0) + (group.as === "checks" ? 1 : n));
  }
  for (const [page, count] of mainByPage.entries()) {
    if (count > 6) fail(`page "${page}" has ${count} main settings (max 6 on surface)`);
  }

  return {
    errors,
    summary: {
      settings: register.length,
      main: register.filter(x => x.data.level === "main").length,
      advanced: register.filter(x => x.data.level === "advanced").length,
      sentences: sentenceCount,
      pages: pages.length,
      finds: finds.length,
      commands: commandIds.size,
      teamSourceKeys,
      personalChecked,
    },
  };
}

if (isEntryPoint(import.meta)) {
  const result = checkSettings();
  if (result.errors.length) {
    console.error(`FAIL: ${result.errors.length} error(s):`);
    for (const err of result.errors) console.error("  -", err);
    process.exit(1);
  }
  const s = result.summary;
  console.log(`OK: ${s.settings} settings (${s.main} main, ${s.advanced} advanced), ${s.sentences} sentences (${s.sentences / 2} per language), ${s.pages} pages, ${s.finds} complaints/moved, ${s.commands} commands, ${s.teamSourceKeys} team source keys${s.personalChecked ? " + personal verified" : ""}`);
}
