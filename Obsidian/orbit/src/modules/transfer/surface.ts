import { personSettings, settings, updateSettings, deviceSettings, type Json, type Setting, type Stay } from "../../kernel/index.ts";
import type { Device } from "./engine.ts";
import { edition } from "./plugins.ts";
import { planLegacySettings, readSettings, REGISTRIES_FILE } from "./legacy-settings.ts";

export const TEAM_MANAGED_FILES = [
  "Tools/obsidian/sync.json",
  "Tools/obsidian/layout.json",
  "Tools/obsidian/protection.json",
  "Tools/obsidian/access.json",
  "Tools/obsidian/projects.json",
  "Tools/obsidian/registries.json",
] as const;

const LEGACY_SCOPE_FILES = ["Collaboration/team/scope.json", "Orbit/data/scope.json", "Collaboration/team/team.json"] as const;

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
  "orbit-projects:apiBase",
  "orbit-identity-text-width",
  "orbit-comments-show-resolved",
  "orbit-personal-comments-show-resolved",
  "orbit-comments-drafts",
  "orbit-comments-drafts:orbit-decisions",
  "orbit-notify-device",
  "orbit-tweet-card-offline",
  "orbit-cards-offline",
  "orbit-board-view",
  "orbit-text-width",
  "obsidian-git:gitPath",
  "split-explorer-off",
  "split-explorer-split-off",
  "split-explorer-sections-account",
  "split-explorer-own-history",
  "split-explorer-history-pruned",
] as const;

const TRACKED_STORAGE_PREFIXES = [
  "orbit-projects:device:",
  "orbit-comments-show-resolved:",
  "orbit-decisions-drafts:",
  "orbit-comments-drafts:",
  "orbit-ui-draft:",
  "orbit-projects-publication:",
  "split-explorer-sections:",
  "account-state:",
] as const;

type Layer = "team" | "person" | "device";

function layerOf(option: Setting, solo: boolean): Layer {
  return option.for !== "device" && !solo && option.when?.role === "maintainer" ? "team" : option.for;
}

async function take(stay: Stay, option: Setting, value: Json, layer: Layer) {
  const module = option.id.split(".")[0]!;
  const mine = personSettings(module, stay.workspace.kind === "solo", stay.me);
  const untouched = () => stay.explain(option).from === "normal"
    && !stay.wrote(deviceSettings, module, "values", option.id)
    && (layer === "device" || (!mine || !stay.wrote(settings, mine, "values", option.id))
      && (layer !== "team" || !stay.wrote(settings, module, "values", option.id)));
  if (!untouched()) return;
  const input = { for: layer, set: { [option.id]: value } };
  const { plan } = await stay.call(updateSettings, input, { dry: true });
  if (untouched()) await stay.call(updateSettings, input, { plan: plan!.seal });
}

export async function readSources(host: Device, ids: readonly string[]) {
  const plugins = host.config + "/plugins/";
  const syncName = (name: string) => plugins + "orbit-sync/" + name + ".json";
  const files = [
    ...ids.map(id => plugins + id + "/data.json"),
    ...["device", "local", "config-state"].map(syncName),
    plugins + "obsidian-git/data.json", ".git/orbit-sync/local.json", ...TEAM_MANAGED_FILES, ...LEGACY_SCOPE_FILES,
  ];
  const strictPaths = new Set([
    ...ids.map(id => plugins + id + "/data.json"),
    syncName("device"), syncName("local"), syncName("config-state"),
    "Tools/obsidian/access.json", ...LEGACY_SCOPE_FILES,
  ]);
  const parsed = new Map<string, Record<string, Json>>();
  const found = new Set<string>();
  let registriesRaw: string | null | undefined;
  await Promise.all(files.map(async path => {
    let text: string | null;
    try { text = await host.read(path); } catch (error) {
      if (path === REGISTRIES_FILE) { registriesRaw = null; return; }
      throw error;
    }
    if (text === null) return;
    found.add(path);
    if (path === REGISTRIES_FILE) { registriesRaw = text; return; }
    if (strictPaths.has(path)) parsed.set(path, readSettings(text));
  }));
  const snapshots = plugins + "orbit-projects/snapshots";
  if (await host.exists(snapshots)) found.add(snapshots);
  const wanted = (key: string) => TRACKED_STORAGE_EXACT.some(name => name === key) || TRACKED_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix));
  const local = host.local(wanted);
  for (const [key, value] of Object.entries(local)) if (value !== null) found.add(key);
  const data = new Map<string, Record<string, Json>>();
  for (const id of ids) {
    const one = parsed.get(plugins + id + "/data.json");
    if (one) data.set(id, one);
  }
  const sync = new Map<string, Record<string, Json>>();
  for (const name of ["device", "local", "config-state"]) {
    const one = parsed.get(syncName(name));
    if (one) sync.set(name, one);
  }
  return {
    sources: [...found].sort(),
    async takeSettings(stay: Stay) {
      const team = stay.workspace.kind === "team", source = edition(ids, team);
      const line = source === "personal" || source === "mixed" && !team ? "personal" : "team";
      const plan = planLegacySettings({
        data, sync, local, ids, team, line, login: stay.me.replace(/^gh-/, ""),
        ...(parsed.get("Tools/obsidian/access.json") && { access: parsed.get("Tools/obsidian/access.json")! }),
        ...(parsed.get("Collaboration/team/scope.json") && { teamScope: parsed.get("Collaboration/team/scope.json")! }),
        ...(parsed.get("Orbit/data/scope.json") && { personalScope: parsed.get("Orbit/data/scope.json")! }),
        ...(parsed.get("Collaboration/team/team.json") && { teamInfo: parsed.get("Collaboration/team/team.json")! }),
        ...(registriesRaw !== undefined && { registriesRaw }),
      });
      let loaded: ReadonlySet<string> | undefined;
      const stop = stay.modules(parts => { loaded ??= new Set(parts.flatMap(part => part.of.settings ?? []).map(one => one.id)); });
      stop();
      const ready: { option: Setting; value: Json; layer: Layer }[] = [];
      for (const item of plan.settings) {
        if (loaded && !loaded.has(item.option.id)) continue;
        if (!team && (item.option.for === "team" || item.option.when?.workspace === "team")) continue;
        if (team && stay.role() !== "maintainer" && layerOf(item.option, false) === "team") continue;
        const layer = layerOf(item.option, !team), input = { for: layer, set: { [item.option.id]: item.value } };
        if (stay.may(updateSettings, input).yes) ready.push({ ...item, layer });
      }
      for (const item of ready) await take(stay, item.option, item.value, item.layer);
      return plan.localGuide ? { person: stay.me, path: plan.localGuide } : undefined;
    },
  };
}
