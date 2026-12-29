import { groupMinutes } from "../../contracts/notify.ts";
import { settingLayout } from "../../contracts/split.ts";
import { guideNote } from "../../contracts/system-guide.ts";
import { deviceSettings, personSettings, Refusal, settings, updateSettings, type Json, type Setting, type Stay } from "../../kernel/index.ts";
import { plain } from "../../shared/old.ts";
import type { Device } from "./engine.ts";
import { edition } from "./plugins.ts";

export const TEAM_MANAGED_FILES = [
  "Tools/obsidian/sync.json",
  "Tools/obsidian/layout.json",
  "Tools/obsidian/protection.json",
  "Tools/obsidian/access.json",
  "Tools/obsidian/projects.json",
  "Tools/obsidian/registries.json",
] as const;

const TRACKED_STORAGE_EXACT = [
  "orbit-identity-device",
  "orbit-identity-team",
  "orbit-personal-device",
  "orbit-personal-started",
  "orbit-lifecycle-retries",
  "orbit-sync-team-layout",
  "orbit-sync-workspace-applied",
  "orbit-projects-last-login",
  "orbit-projects-publications",
  "orbit-comments-show-resolved",
  "orbit-personal-comments-show-resolved",
  "orbit-comments-drafts",
  "orbit-comments-drafts:orbit-decisions",
  "orbit-notify-device",
  "orbit-tweet-card-offline",
  "orbit-cards-offline",
  "orbit-board-view",
  "obsidian-git:gitPath",
  "split-explorer-off",
  "split-explorer-split-off",
  "split-explorer-sections-account",
  "split-explorer-own-history",
  "split-explorer-history-pruned",
] as const;

const TRACKED_STORAGE_PREFIXES = [
  "orbit-decisions-drafts:",
  "orbit-comments-drafts:",
  "orbit-ui-draft:",
  "orbit-projects-publication:",
  "split-explorer-sections:",
  "account-state:",
] as const;

const damaged = () => new Refusal("unreadable", { zh: "旧版设置文件损坏。", en: "An old settings file is damaged." });

function readSettings(text: string): Record<string, Json> {
  try {
    const data: Record<string, Json> = JSON.parse(text.replace(/^\uFEFF/, ""));
    if (plain(data)) return data;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw damaged();
}

async function take<T extends Json>(stay: Stay, option: Setting<T>, value: T | undefined) {
  if (value === undefined) return;
  const module = option.id.split(".")[0]!;
  const mine = personSettings(module, stay.workspace.kind === "solo", stay.me);
  const untouched = () => stay.explain(option).from === "normal"
    && !stay.wrote(deviceSettings, module, "values", option.id)
    && (option.for === "device" || mine && !stay.wrote(settings, mine, "values", option.id));
  if (!untouched()) return;
  const input = { for: option.for, set: { [option.id]: value } };
  const { plan } = await stay.call(updateSettings, input, { dry: true });
  if (untouched()) await stay.call(updateSettings, input, { plan: plan!.seal });
}

export async function readSources(host: Device, ids: readonly string[]) {
  const plugins = host.config + "/plugins/";
  const files = [
    ...ids.filter(id => id !== "orbit-pdf").map(id => plugins + id + "/data.json"),
    ...["device", "local", "config-state"].map(name => plugins + "orbit-sync/" + name + ".json"),
    plugins + "obsidian-git/data.json", ".git/orbit-sync/local.json", ...TEAM_MANAGED_FILES,
  ];
  let guide: Json | undefined, minutes: Json | undefined, layout: Json | undefined, active: Json | undefined;
  const found = new Set<string>();
  await Promise.all(files.map(async path => {
    const text = await host.read(path);
    if (text === null) return;
    found.add(path);
    if (path === plugins + "orbit-identity/data.json") guide = readSettings(text).guidePage;
    if (path === plugins + "orbit-notify/data.json") minutes = readSettings(text).foldMinutes;
    if (path === plugins + "orbit-split-explorer/data.json") {
      const data = readSettings(text);
      layout = data.layout;
      active = data.splitActive;
    }
  }));
  const snapshots = plugins + "orbit-projects/snapshots";
  if (await host.exists(snapshots)) found.add(snapshots);
  const wanted = (key: string) => TRACKED_STORAGE_EXACT.some(name => name === key) || TRACKED_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix));
  const local = host.local(wanted);
  for (const [key, value] of Object.entries(local)) if (value !== null) found.add(key);
  const off = local["split-explorer-off"] ?? local["split-explorer-split-off"];
  return {
    sources: [...found].sort(),
    async takeSettings(stay: Stay) {
      const team = stay.workspace.kind === "team";
      const source = edition(ids, team);
      const line = source === "mixed" ? team ? "team" : "personal" : source;
      const read = <T extends Json>(option: Setting<T>, key: string, value?: Json) => {
        if (value === undefined) return;
        const result = option.replaces?.find(r => r.key === line + "/" + key)?.read?.(value);
        if (result === undefined) throw damaged();
        return result;
      };
      const localGuide = team ? read(guideNote, "orbit-identity/setting/guidePage", guide) : undefined;
      const interval = read(groupMinutes, "orbit-notify/setting/foldMinutes", minutes);
      const style = read(settingLayout, "orbit-split-explorer/setting/layout", layout);
      const split = (value?: Json) => read(settingLayout, "orbit-split-explorer/setting/splitActive", value);
      let mode = split(active);
      if (ids.includes("orbit-split-explorer") && style !== "lists" && off != null) {
        if (off === '"1"' || off === "1") mode = split(false);
        else if (off === '"0"' || off === "0") mode = split(true);
        else throw damaged();
      }
      await take(stay, groupMinutes, interval);
      await take(stay, settingLayout, mode === "single" ? mode : style ?? mode);
      return localGuide ? { person: stay.me, path: localGuide } : undefined;
    },
  };
}
