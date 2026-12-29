import { enforceRules } from "../../contracts/access.ts";
import { remind } from "../../contracts/calendar.ts";
import {
  align, cacheLimit, cardWidth, colorScheme, dateFormat, density, fetchOnline, mediaHeight, namedLinks, pasteAsCard,
  refreshHours, showIn, showInArchive, xCommunityNotes, xCounts, xCoverSensitive, xMedia, xPlayHere, xPreviews, xQuotes, xReplyTo,
} from "../../contracts/card.ts";
import { collapseMargin, marginWidth, showInMargin, showResolved } from "../../contracts/comment.ts";
import { keepOwnAppearance } from "../../contracts/config.ts";
import { defaultTieBreaker } from "../../contracts/decision.ts";
import { openNotes } from "../../contracts/detail.ts";
import { diagramFitWidth, diagramFullSizeButton, diagramOrbitTheme } from "../../contracts/diagram.ts";
import { excludedFolders, watchedFolders } from "../../contracts/document.ts";
import { pdfCustomCss, replaceBuiltinPdf } from "../../contracts/export.ts";
import { hostAddress, signInWith } from "../../contracts/forge-act.ts";
import { askGitHubFirst, gitBranch, gitInterval, gitProgram, gitRunner } from "../../contracts/git.ts";
import { privateFolder } from "../../contracts/guard.ts";
import { GITHUB_LOGIN, memberFolder, personOfLogin, rosterNote, weeklyFolder } from "../../contracts/identity.ts";
import { parseNoteWidth, settingStatusBarEntries, settingTextWidthDefault } from "../../contracts/layout.ts";
import { archiveFolder, archiveOf } from "../../contracts/lifecycle.ts";
import { agents, comments, decisions, edits, groupMinutes, mentions, reviews, systemBanners, tasks } from "../../contracts/notify.ts";
import { auto } from "../../contracts/property.ts";
import {
  settingDefaultMoveScope, settingDeviceRules, settingHiddenExceptions, settingHiddenExtensions, settingHiddenSection,
  settingKeepHistory, settingLayout, settingNewestFirst, settingSectionProperty, settingShowHidden,
} from "../../contracts/split.ts";
import { guideNote } from "../../contracts/system-guide.ts";
import { uiLanguage } from "../../contracts/ui.ts";
import { hasBlockedSharedValue, Refusal, type Json, type Setting } from "../../kernel/index.ts";
import { plain } from "../../shared/old.ts";

export const LEGACY_SETTINGS: readonly Setting[] = [
  enforceRules, remind, align, cacheLimit, cardWidth, colorScheme, dateFormat, density, fetchOnline, mediaHeight, namedLinks,
  pasteAsCard, refreshHours, showIn, showInArchive, xCommunityNotes, xCounts, xCoverSensitive, xMedia, xPlayHere,
  xPreviews, xQuotes, xReplyTo, collapseMargin, marginWidth, showInMargin, showResolved, keepOwnAppearance, defaultTieBreaker,
  openNotes, diagramFitWidth, diagramFullSizeButton, diagramOrbitTheme, excludedFolders, watchedFolders, pdfCustomCss,
  replaceBuiltinPdf, hostAddress, signInWith, askGitHubFirst, gitBranch, gitInterval, gitProgram, gitRunner, privateFolder,
  memberFolder, rosterNote, weeklyFolder, settingStatusBarEntries, settingTextWidthDefault, archiveFolder, agents, comments,
  decisions, edits, groupMinutes, mentions, reviews, systemBanners, tasks, auto, settingDefaultMoveScope, settingDeviceRules,
  settingHiddenExceptions, settingHiddenExtensions, settingHiddenSection, settingKeepHistory, settingLayout, settingNewestFirst,
  settingSectionProperty, settingShowHidden, guideNote, uiLanguage,
];

export const damaged = () => new Refusal("unreadable", { zh: "旧版设置文件损坏。", en: "An old settings file is damaged." });

export function readSettings(text: string): Record<string, Json> {
  try {
    const data: Record<string, Json> = JSON.parse(text.replace(/^\uFEFF/, ""));
    if (plain(data)) return data;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw damaged();
}

export interface LegacySettingsInput {
  readonly data: ReadonlyMap<string, Record<string, Json>>;
  readonly sync: ReadonlyMap<string, Record<string, Json>>;
  readonly access?: Record<string, Json>;
  readonly login?: string;
  readonly teamScope?: Record<string, Json>;
  readonly personalScope?: Record<string, Json>;
  readonly teamInfo?: Record<string, Json>;
  readonly local: Readonly<Record<string, string | null>>;
  readonly ids: readonly string[];
  readonly team: boolean;
  readonly line: "team" | "personal";
}

export interface PlannedSetting { readonly option: Setting; readonly value: Json }
export interface LegacySettingsPlan { readonly settings: readonly PlannedSetting[]; readonly localGuide?: string }

const SPECIAL_ONLY = new Set([
  "system.guide-note", "split.layout", "notify.system-banners", "card.show-in", "card.fetch-online",
  "document.excluded-folders", "decision.tie-breaker", "guard.private-folder", "detail.open-notes",
]);

const own = (obj: Record<string, unknown> | undefined, key: string): Json | undefined =>
  obj && Object.hasOwn(obj, key) ? (obj[key] as Json) : undefined;

function fieldValue(data: Record<string, Json> | undefined, field: string): Json | undefined {
  if (!data) return undefined;
  if (field.includes(".")) {
    let cur: unknown = data;
    for (const part of field.split(".")) {
      if (!plain(cur) || !Object.hasOwn(cur, part)) { cur = undefined; break; }
      cur = cur[part];
    }
    if (cur !== undefined) return cur as Json;
  }
  return own(data, field) as Json | undefined;
}

function checked(option: Setting, value: Json): Json {
  try {
    const result: Json = option.type.check(value, option.id);
    return result;
  } catch {
    throw damaged();
  }
}

function readerOf(option: Setting, line: "team" | "personal", field: string): (raw: Json) => Json {
  const entries = (option.replaces ?? []).filter(entry => entry.key.split("/").slice(3).join("/") === field);
  const entry = entries.find(item => item.key.startsWith(line + "/")) ?? entries[0];
  if (!entry?.read) throw damaged();
  const read = entry.read;
  return raw => {
    let value: Json | undefined;
    try { value = read(raw); } catch { throw damaged(); }
    if (value === undefined) throw damaged();
    return value;
  };
}

function unquoteStorage(raw: string): Json {
  try {
    const parsed: Json = JSON.parse(raw);
    return typeof parsed === "string" || typeof parsed === "boolean" || parsed === null ? parsed : raw;
  } catch {
    return raw;
  }
}

function fallbackRead(option: Setting, raw: Json): Json | undefined {
  switch (option.id) {
    case "calendar.reminders":
    case "git.ask-github-first":
      return typeof raw === "boolean" ? raw : undefined;
    case "git.program":
      return typeof raw === "string" ? raw.trim() : undefined;
    case "identity.member-folder":
      return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
    case "identity.roster-note":
      return typeof raw === "string" ? raw.trim() : undefined;
    case "identity.weekly-folder":
      return typeof raw === "string" ? raw : undefined;
    case "lifecycle.archive-folder":
      return typeof raw === "string" ? archiveOf(raw) : undefined;
    default:
      return undefined;
  }
}

function storageObject(raw: string | null | undefined): Record<string, Json> | undefined {
  if (raw == null) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return plain(value) ? (value as Record<string, Json>) : undefined;
  } catch {
    return undefined;
  }
}

export function planLegacySettings(input: LegacySettingsInput): LegacySettingsPlan {
  const overrides = new Map<string, PlannedSetting>();
  const solo = !input.team;
  const checkedForLayer = (option: Setting, value: Json): Json => {
    const result = checked(option, value);
    const layer = option.for !== "device" && !solo && option.when?.role === "maintainer" ? "team" : option.for;
    if (layer !== "device" && hasBlockedSharedValue(option.id, result)) throw damaged();
    return result;
  };
  const put = (option: Setting, value: Json) => overrides.set(option.id, { option, value: checkedForLayer(option, value) });
  const rawField = (plugin: string, field: string): Json | undefined => {
    const data = input.data.get(plugin);
    if (field === "access.enforce") return (own(input.access, "enforce") as Json | undefined) ?? fieldValue(data, field);
    if (field === "team.tieBreaker") return (own(input.teamInfo, "tieBreaker") as Json | undefined) ?? fieldValue(data, field);
    if (field === "rosterSource") {
      return (own(input.teamScope, "rosterSource") as Json | undefined) ?? fieldValue(data, "scope.rosterSource") ?? fieldValue(data, field);
    }
    if (field === "watchedFolders" || field === "excludedFolders") {
      const scope = plugin === "orbit-board" ? input.teamScope : plugin === "orbit-personal" ? input.personalScope : undefined;
      return (own(scope, field) as Json | undefined) ?? fieldValue(data, "scope." + field) ?? fieldValue(data, field);
    }
    if (plugin === "orbit-sync") {
      return (own(input.sync.get("device"), field) as Json | undefined)
        ?? (own(input.sync.get("local"), field) as Json | undefined) ?? fieldValue(data, field);
    }
    if (plugin === "orbit-tweet-card" && plain(data?.settings)) {
      return fieldValue(data.settings as Record<string, Json>, field) ?? fieldValue(data, field);
    }
    return fieldValue(data, field);
  };

  let localGuide: string | undefined;
  const guideRaw = fieldValue(input.data.get("orbit-identity"), "guidePage");
  if (input.team && guideRaw !== undefined) {
    const guide = readerOf(guideNote, input.line, "guidePage")(guideRaw);
    if (typeof guide !== "string") throw damaged();
    localGuide = guide || undefined;
  }

  const splitData = input.data.get("orbit-split-explorer");
  const layoutRaw = fieldValue(splitData, "layout"), activeRaw = fieldValue(splitData, "splitActive");
  const readLayout = readerOf(settingLayout, input.line, "layout"), readSplit = readerOf(settingLayout, input.line, "splitActive");
  const style = layoutRaw !== undefined ? readLayout(layoutRaw) : undefined;
  let mode: Json | undefined = activeRaw !== undefined ? readSplit(activeRaw) : undefined;
  const off = input.local["split-explorer-off"] ?? input.local["split-explorer-split-off"];
  if (input.ids.includes("orbit-split-explorer") && style !== "lists" && off != null) {
    if (off === '"1"' || off === "1") mode = readSplit(false);
    else if (off === '"0"' || off === "0") mode = readSplit(true);
    else throw damaged();
  }
  const chosenLayout = mode === "single" ? mode : style ?? mode;
  if (chosenLayout !== undefined) put(settingLayout, chosenLayout);

  const notifyData = input.data.get("orbit-notify");
  const enabledRaw = fieldValue(notifyData, "enabled"), previewsRaw = fieldValue(notifyData, "previews");
  if (enabledRaw !== undefined || previewsRaw !== undefined) {
    if (enabledRaw !== undefined && typeof enabledRaw !== "boolean" || previewsRaw !== undefined && typeof previewsRaw !== "boolean") {
      throw damaged();
    }
    put(systemBanners, enabledRaw === false ? "off" : previewsRaw === true ? "text" : "plain");
  }

  const liveRaw = rawField("orbit-tweet-card", "livePreview"), readRaw = rawField("orbit-tweet-card", "readingView");
  if (liveRaw !== undefined || readRaw !== undefined) {
    if (liveRaw !== undefined && typeof liveRaw !== "boolean" || readRaw !== undefined && typeof readRaw !== "boolean") throw damaged();
    const live = liveRaw !== false, reading = readRaw !== false;
    put(showIn, live && reading ? "both" : !live && reading ? "reading" : live && !reading ? "preview" : "off");
  }

  const localOffline = input.local[input.line === "team" ? "orbit-tweet-card-offline" : "orbit-cards-offline"]
    ?? input.local[input.line === "team" ? "orbit-cards-offline" : "orbit-tweet-card-offline"];
  const readOffline = readerOf(fetchOnline, input.line, "offline");
  if (localOffline !== undefined && localOffline !== null) {
    const v = readOffline(unquoteStorage(localOffline));
    put(fetchOnline, v);
  } else {
    const rawOffline = rawField("orbit-tweet-card", "offline");
    if (rawOffline !== undefined) put(fetchOnline, readOffline(rawOffline));
  }

  if (input.line === "team") {
    const tieRaw = own(input.teamInfo, "tieBreaker");
    if (tieRaw !== undefined && tieRaw !== null) {
      if (typeof tieRaw !== "string") throw damaged();
      const login = tieRaw.trim().replace(/^@/, "").toLowerCase();
      if (login) {
        if (!GITHUB_LOGIN.test(login)) throw damaged();
        put(defaultTieBreaker, personOfLogin(login));
      }
    }
  }

  const syncState = input.sync.get("config-state"), syncData = input.data.get("orbit-sync");
  const appearanceRaw = own(syncState, "keepsAppearance") ?? own(syncState, "appearance")
    ?? own(syncData, "keepsAppearance") ?? own(syncData, "appearance");
  if (appearanceRaw !== undefined) {
    const readAppearance = readerOf(keepOwnAppearance, "team", "keepsAppearance");
    put(keepOwnAppearance, readAppearance(appearanceRaw as Json));
  }

  const textWidthLocal = input.local["orbit-identity-text-width"] ?? input.local["orbit-text-width"];
  if (textWidthLocal != null) {
    const step = parseNoteWidth(unquoteStorage(textWidthLocal));
    if (step === null) throw damaged();
    put(settingTextWidthDefault, readerOf(settingTextWidthDefault, input.line, "textWidthDefault")(step));
  }

  const lastLoginRaw = input.local["orbit-projects-last-login"];
  const lastLogin = lastLoginRaw ? String(unquoteStorage(lastLoginRaw)) : "";
  const activeLogin = (lastLogin || input.login || "").toLowerCase();
  const accountKey = (prefix: string): string | undefined => {
    const keys = Object.keys(input.local).filter(key => key.startsWith(prefix) && input.local[key] != null);
    return keys.find(key => key.toLowerCase() === prefix + activeLogin) ?? (keys.length === 1 ? keys[0] : undefined);
  };

  const notifyDevice = storageObject(input.local["orbit-notify-device"]);
  const openInRaw = own(notifyDevice, "openIn") ?? fieldValue(input.data.get("orbit-notify"), "openIn");
  if (openInRaw !== undefined) put(openNotes, readerOf(openNotes, input.line, "openIn")(openInRaw));

  const apiBaseLocal = input.local["orbit-projects:apiBase"];
  if (apiBaseLocal != null) put(hostAddress, readerOf(hostAddress, input.line, "apiBase")(unquoteStorage(apiBaseLocal)));

  const projectDeviceKey = accountKey("orbit-projects:device:");
  const projectSourceRaw = own(projectDeviceKey ? storageObject(input.local[projectDeviceKey]) : undefined, "source");
  if (projectSourceRaw !== undefined) put(signInWith, readerOf(signInWith, input.line, "source")(projectSourceRaw));

  const resolvedKey = accountKey("orbit-comments-show-resolved:");
  const resolvedLocal = resolvedKey ? input.local[resolvedKey] : input.local["orbit-comments-show-resolved"] ?? input.local["orbit-personal-comments-show-resolved"];
  if (resolvedLocal != null) put(showResolved, readerOf(showResolved, input.line, "showResolved")(unquoteStorage(resolvedLocal)));

  const excludedSources: unknown[] = [];
  if (input.data.has("orbit-identity")) excludedSources.push(fieldValue(input.data.get("orbit-identity"), "excludedFolders"));
  if (input.ids.includes("orbit-board") || input.ids.includes("orbit-identity")) {
    excludedSources.push(own(input.teamScope, "excludedFolders"), fieldValue(input.data.get("orbit-board"), "scope.excludedFolders"));
  }
  if (input.ids.includes("orbit-personal") || input.data.has("orbit-personal")) {
    excludedSources.push(own(input.personalScope, "excludedFolders"), fieldValue(input.data.get("orbit-personal"), "scope.excludedFolders"),
      fieldValue(input.data.get("orbit-personal"), "excludedFolders"));
  }
  const presentExcluded = excludedSources.filter(value => value !== undefined);
  if (presentExcluded.length) {
    const names: string[] = [];
    for (const list of presentExcluded) {
      if (!Array.isArray(list) || list.some(one => typeof one !== "string")) throw damaged();
      for (const name of list as string[]) {
        const clean = name.replaceAll("\\", "/").replace(/\/+$/, "");
        if (clean) names.push(clean);
      }
    }
    if (names.length) put(excludedFolders, [...new Set(names)]);
  }

  const settings: PlannedSetting[] = [];
  for (const option of LEGACY_SETTINGS) {
    const existing = overrides.get(option.id);
    if (existing) { settings.push(existing); continue; }
    if (SPECIAL_ONLY.has(option.id)) continue;
    const allEntries = option.replaces ?? [];
    const candidates = [
      ...allEntries.filter(entry => entry.key.startsWith(input.line + "/")),
      ...allEntries.filter(entry => !entry.key.startsWith(input.line + "/")),
    ];
    const seen = new Set<string>();
    for (const entry of candidates) {
      const parts = entry.key.split("/"), plugin = parts[1]!, field = parts.slice(3).join("/");
      const tag = plugin + "/" + field;
      if (seen.has(tag)) continue;
      seen.add(tag);
      const raw = rawField(plugin, field);
      if (raw === undefined) continue;
      if (option.id === "identity.member-folder" && raw === "") continue;
      let value: Json | undefined;
      try { value = entry.read ? entry.read(raw) : fallbackRead(option, raw); } catch { throw damaged(); }
      if (value === undefined) throw damaged();
      settings.push({ option, value: checkedForLayer(option, value) });
      break;
    }
  }
  const kept = settings.filter(item => item.option.id !== "guard.private-folder"
    && !(solo && (item.option.for === "team" || item.option.when?.workspace === "team")));
  return { settings: kept, ...(localGuide !== undefined && { localGuide }) };
}
