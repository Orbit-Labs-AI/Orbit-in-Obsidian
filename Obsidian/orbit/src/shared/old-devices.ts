import type { DeviceFiles, DeviceInfo, TeamInfo } from "../contracts/transfer.ts";
import { deviceSilence, oldTeamLayouts, plain, UUID } from "./old.ts";

type Login = (value: unknown) => value is string;

export const day = 86_400_000, month = 30 * day;
const date = (value: unknown): value is string => typeof value === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value));
export const readsStore = (build: string) => {
  const parts = /^(\d+)\.(\d+)\.(\d+)(?:[+-]|$)/.exec(build);
  return !!parts && (+parts[1]! > 0 || +parts[2]! > 0 || +parts[3]! >= 6);
};

function settings(value: unknown, team: TeamInfo, login: Login) {
  if (!plain(value) || value.schema !== 1 || value.tieBreaker !== "" && !login(value.tieBreaker) ||
    value.decisionFormat !== 1 && value.decisionFormat !== 2 ||
    Object.keys(value).some(key => !["schema", "tieBreaker", "decisionFormat", "decisionFormatBy", "decisionFormatAt", "changedBy", "changedAt"].includes(key))) return false;
  if (value.decisionFormat === 2 || "decisionFormatBy" in value || "decisionFormatAt" in value) {
    if (!login(value.decisionFormatBy) || !date(value.decisionFormatAt)) return false;
    team.decisionFormatBy = value.decisionFormatBy;
    team.decisionFormatAt = value.decisionFormatAt;
  }
  if ("changedBy" in value || "changedAt" in value) {
    if (!login(value.changedBy) || !date(value.changedAt)) return false;
    team.changedBy = value.changedBy;
    team.changedAt = value.changedAt;
  }
  team.tieBreaker = value.tieBreaker;
  team.decisionFormat = value.decisionFormat;
  return true;
}

function record(value: unknown, name: string, login: Login) {
  if (!plain(value) || value.schema !== 1 || Object.keys(value).length !== 6 || !login(value.login) ||
    typeof value.device !== "string" || !UUID.test(value.device) || name !== value.login + "--" + value.device + ".json" ||
    typeof value.build !== "string" || !/^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(value.build) || !date(value.at) ||
    typeof value.decisionFormat !== "number" || !Number.isSafeInteger(value.decisionFormat) || value.decisionFormat < 1 || value.decisionFormat > 1000) return;
  return { device: value.device, person: value.login, build: value.build, decisionFormat: value.decisionFormat, seen: value.at };
}

export async function earlier(files: Pick<DeviceFiles, "read" | "list">, now: number, members: Set<string>, problems: Set<string>, logins: RegExp) {
  const login: Login = (value): value is string => typeof value === "string" && logins.test(value);
  const team: TeamInfo = { tieBreaker: "", decisionFormat: 1, decisionFormatBy: "", decisionFormatAt: null,
    changedBy: "", changedAt: null, maintainers: [], decisionWaiting: [] };
  const old = new Map<string, DeviceInfo>();
  const read = async (path: string, required = false) => {
    try {
      const raw = await files.read(path);
      if (raw !== null) return JSON.parse(raw) as unknown;
      if (required) problems.add(path);
    } catch {
      problems.add(path);
    }
    return undefined;
  };
  const folders = new Map<string, readonly string[]>();
  const list = async (path: string) => {
    if (!folders.has(path)) {
      try {
        const paths = await files.list(path);
        folders.set(path, paths.filter(p => p.slice(0, p.lastIndexOf("/")) === path));
      } catch {
        problems.add(path);
        folders.set(path, []);
      }
    }
    return folders.get(path)!;
  };
  const policyPath = "Tools/obsidian/sync.json", policy = await read(policyPath);
  if (policy !== undefined) {
    if (!plain(policy) || policy.maintainers !== undefined && (!Array.isArray(policy.maintainers) || !policy.maintainers.every(login))) problems.add(policyPath);
    else if (Array.isArray(policy.maintainers)) team.maintainers = [...new Set<string>(policy.maintainers)].sort();
  }
  let current: string | undefined;
  for (const [root, config, state] of oldTeamLayouts) {
    const teamPath = root + "/" + config + "team.json", configFile = await read(teamPath);
    if (configFile !== undefined) {
      if (current && current !== JSON.stringify(configFile) || !settings(configFile, team, login)) problems.add(teamPath);
      else current = JSON.stringify(configFile);
    }
    const rosterPath = root + "/" + config + "members.json", roster = await read(rosterPath);
    if (roster !== undefined) {
      if (plain(roster) && roster.schema === 1 && Array.isArray(roster.members)) {
        for (const member of roster.members) {
          if (plain(member) && login(member.id)) members.add(member.id);
          else problems.add(rosterPath);
        }
      } else problems.add(rosterPath);
    }
    for (const path of await list(root + "/" + state + "devices")) {
      const name = path.slice(path.lastIndexOf("/") + 1);
      if (name === "README.md" || name === ".DS_Store") continue;
      const row = record(await read(path, true), name, login);
      if (!row) { problems.add(path); continue; }
      let seen = Date.parse(row.seen);
      const account = root + "/" + state + "accounts/" + row.person;
      for (const file of await list(account)) {
        if (!file.endsWith("--" + row.device + ".json")) continue;
        const value = await read(file, true);
        if (!plain(value) || value.schema !== 1 || value.login !== row.person || value.device !== row.device ||
          !plain(value.entries) || typeof value.namespace !== "string" || file !== account + "/" + value.namespace + "--" + row.device + ".json") {
          problems.add(file);
          continue;
        }
        for (const pair of Object.values(value.entries)) {
          if (!Array.isArray(pair) || pair.length !== 2 || !Number.isSafeInteger(pair[1]) || pair[1] <= 0) problems.add(file);
          else if (pair[1] <= now + day) seen = Math.max(seen, pair[1]);
        }
      }
      const previous = old.get(name);
      if (previous && Date.parse(previous.seen!) > seen) continue;
      if (previous && Date.parse(previous.seen!) === seen && (previous.build !== row.build || previous.decisionFormat !== row.decisionFormat)) problems.add(path);
      old.set(name, { ...row, seen: new Date(seen).toISOString(), old: [], here: false, readsStore: readsStore(row.build),
        is: now - seen > deviceSilence ? "silent" : "old", recent: now - seen <= month });
    }
  }
  return { team, old };
}
