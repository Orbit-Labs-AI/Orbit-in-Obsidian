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
import { archiveFolder, archiveOf, attachmentLists } from "../../contracts/lifecycle.ts";
import { agents, comments, decisions, edits, groupMinutes, mentions, reviews, systemBanners, tasks } from "../../contracts/notify.ts";
import { auto } from "../../contracts/property.ts";
import {
  settingDefaultMoveScope, settingDeviceRules, settingHiddenExceptions, settingHiddenExtensions, settingHiddenSection,
  settingKeepHistory, settingLayout, settingNewestFirst, settingSectionProperty, settingShowHidden,
} from "../../contracts/split.ts";
import { guideNote } from "../../contracts/system-guide.ts";
import { uiLanguage } from "../../contracts/ui.ts";
import { hasBlockedSharedValue, Refusal, type Json, type Setting, type Words } from "../../kernel/index.ts";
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
  readonly registriesRaw?: string | null;
}

export interface PlannedSetting { readonly option: Setting; readonly value: Json }
export interface LegacySettingsPlan {
  readonly settings: readonly PlannedSetting[];
  readonly localGuide?: string;
  readonly attachmentProblems: readonly AttachmentListProblem[];
}
export interface AttachmentListProblem { readonly id: string; readonly why: Words }
export const REGISTRIES_FILE = "Tools/obsidian/registries.json";

const REG_ID = /^[a-z][a-z0-9-]{0,31}$/, CTL = /[\x00-\x1f\x7f]/, ENTRY_KEYS = new Set(["id", "path", "format", "files", "excluded"]);
const PROTECTED_LIST_ROOT = /^(?:orbit|collaboration|private|私人|私有)$/i;
const relOk = (p: unknown): p is string =>
  typeof p === "string" && p.length > 0 && p.length <= 1024 && !CTL.test(p) && p[0] !== "/" && !p.includes("\\")
  && p.split("/").every(s => s && s !== "." && s !== ".." && s[0] !== ".");
const nfcLower = (p: string) => p.normalize("NFC").toLowerCase();
const within = (p: string, f: string) => {
  const a = nfcLower(p), b = nfcLower(f);
  return Boolean(b) && (a === b || a.startsWith(b + "/"));
};

export function parseAttachmentListReport(raw: string | null | undefined): { readonly paths: string[]; readonly problems: AttachmentListProblem[] } {
  const paths: string[] = [], problems: AttachmentListProblem[] = [];
  if (raw === undefined) return { paths, problems };
  const unreadable = { zh: "旧版附件清单声明文件无法读取，原文件保持不变，其余接管照常进行。", en: "The old attachment list declaration file could not be read. It is left unchanged and the rest of takeover continues." };
  if (raw === null) return { paths, problems: [{ id: "unreadable", why: unreadable }] };
  if (!raw.trim()) return { paths, problems };
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
  if (!plain(parsed) || parsed.version !== 1) {
    return { paths, problems: [{ id: "version", why: { zh: "附件清单声明文件的格式或版本不对，未读取其中的声明。", en: "The attachment list declaration file is not valid JSON of the expected version, so its declarations were not read." } }] };
  }
  const ls = parsed.registries;
  if (!Array.isArray(ls)) {
    return { paths, problems: [{ id: "registries", why: { zh: "附件清单声明文件中的清单项不是列表，未读取其中的声明。", en: "The registries list in the declaration file is not a list, so its declarations were not read." } }] };
  }
  if (ls.length > 8) {
    problems.push({ id: "too-many", why: { zh: "附件清单声明的条目超过上限，只核对前八项。", en: "More than eight registries are declared; only the first eight entries are considered." } });
  }
  const ids = new Set<string>();
  for (const [index, entry] of ls.slice(0, 8).entries()) {
    const obj = plain(entry) ? entry : undefined;
    const label = obj && typeof obj.id === "string" && obj.id ? obj.id.slice(0, 60) : "entry-" + (index + 1);
    const rawPath = obj && typeof obj.path === "string" ? obj.path : "";
    const slash = rawPath.lastIndexOf("/");
    const dp = slash < 0 ? "" : rawPath.slice(0, slash);
    const filesDir = obj?.files === undefined ? dp : obj.files;
    const bad = !obj
      || Object.keys(obj).some(key => !ENTRY_KEYS.has(key))
      || typeof obj.id !== "string" || !REG_ID.test(obj.id) || ids.has(obj.id)
      || !relOk(obj.path) || obj.path.length > 1000 || !/\.json$/i.test(obj.path)
      || obj.format !== "teamhub-attachments"
      || (obj.files !== undefined && !relOk(obj.files))
      || !dp || typeof filesDir !== "string" || !within(obj.path, filesDir)
      || (obj.excluded !== undefined && (!Array.isArray(obj.excluded) || obj.excluded.length > 16 || obj.excluded.some(x => !relOk(x))))
      || PROTECTED_LIST_ROOT.test(rawPath.split("/")[0] ?? "");
    if (!obj || bad || typeof obj.id !== "string" || typeof obj.path !== "string") {
      problems.push({
        id: index + ":" + label,
        why: {
          zh: "一条附件清单声明不符合规则，已跳过这一条，其余有效声明照常接管。",
          en: "An attachment list entry does not follow the registry rules and was skipped; other valid entries still carry over.",
        },
      });
      continue;
    }
    ids.add(obj.id);
    paths.push(obj.path);
  }
  return { paths, problems };
}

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

export function oldStorageValue(raw: string | null | undefined): Json | undefined {
  if (raw == null) return undefined;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return raw; }
  if (typeof value === "string") {
    const inner = value.trim();
    if (inner.startsWith("{") || inner.startsWith("[")) {
      try { const parsed: Json = JSON.parse(inner); return parsed === null ? undefined : parsed; } catch { return value; }
    }
  }
  return value === null ? undefined : (value as Json);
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
  const off = oldStorageValue(input.local["split-explorer-off"]) ?? oldStorageValue(input.local["split-explorer-split-off"]);
  if (input.ids.includes("orbit-split-explorer") && style !== "lists" && off !== undefined) {
    if (off === "1" || off === 1) mode = readSplit(false);
    else if (off === "0" || off === 0) mode = readSplit(true);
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

  const localOffline = oldStorageValue(input.local[input.line === "team" ? "orbit-tweet-card-offline" : "orbit-cards-offline"])
    ?? oldStorageValue(input.local[input.line === "team" ? "orbit-cards-offline" : "orbit-tweet-card-offline"]);
  const readOffline = readerOf(fetchOnline, input.line, "offline");
  if (localOffline !== undefined) {
    put(fetchOnline, readOffline(localOffline));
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

  const textWidthLocal = oldStorageValue(input.local["orbit-identity-text-width"]) ?? oldStorageValue(input.local["orbit-text-width"]);
  if (textWidthLocal !== undefined) {
    const step = parseNoteWidth(textWidthLocal);
    if (step === null) throw damaged();
    put(settingTextWidthDefault, readerOf(settingTextWidthDefault, input.line, "textWidthDefault")(step));
  }

  const cleanLogin = (value: string) => value.trim().toLowerCase().replace(/^gh-/, "").replace(/^@/, "");
  const knownLogin = input.login ? cleanLogin(input.login) : "";
  const lastLoginValue = oldStorageValue(input.local["orbit-projects-last-login"]);
  const lastLogin = typeof lastLoginValue === "string" ? cleanLogin(lastLoginValue) : "";
  const exactLogin = knownLogin && knownLogin !== "me" ? knownLogin : input.team ? "" : lastLogin;
  const accountEntry = (prefix: string, unkeyed?: string): Json | undefined => {
    if (exactLogin) {
      const wanted = (prefix + exactLogin).toLowerCase();
      const key = Object.keys(input.local).find(name => name.toLowerCase() === wanted && oldStorageValue(input.local[name]) !== undefined);
      if (key !== undefined) return oldStorageValue(input.local[key]);
    }
    return oldStorageValue(input.local[prefix + "default"]) ?? (unkeyed ? oldStorageValue(input.local[unkeyed]) : undefined);
  };

  const notifyStored = oldStorageValue(input.local["orbit-notify-device"]);
  const notifyDevice = plain(notifyStored) ? notifyStored : undefined;
  const openInRaw = own(notifyDevice, "openIn") ?? fieldValue(input.data.get("orbit-notify"), "openIn");
  if (openInRaw !== undefined) put(openNotes, readerOf(openNotes, input.line, "openIn")(openInRaw));

  const apiBaseLocal = oldStorageValue(input.local["orbit-projects:apiBase"]);
  if (apiBaseLocal !== undefined) put(hostAddress, readerOf(hostAddress, input.line, "apiBase")(apiBaseLocal));

  const projectDevice = accountEntry("orbit-projects:device:");
  const projectSourceRaw = plain(projectDevice) ? own(projectDevice, "source") : undefined;
  if (projectSourceRaw !== undefined) put(signInWith, readerOf(signInWith, input.line, "source")(projectSourceRaw));

  const resolvedLocal = accountEntry("orbit-comments-show-resolved:", "orbit-comments-show-resolved")
    ?? oldStorageValue(input.local["orbit-personal-comments-show-resolved"]);
  if (resolvedLocal !== undefined) put(showResolved, readerOf(showResolved, input.line, "showResolved")(resolvedLocal));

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
  const attachment = input.team ? parseAttachmentListReport(input.registriesRaw) : { paths: [] as string[], problems: [] as AttachmentListProblem[] };
  if (attachment.paths.length) kept.push({ option: attachmentLists, value: checkedForLayer(attachmentLists, attachment.paths) });
  return { settings: kept, ...(localGuide !== undefined && { localGuide }), attachmentProblems: attachment.problems };
}
