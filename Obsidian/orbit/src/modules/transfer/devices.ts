import { recordAccess, type MayChange } from "../../contracts/access.ts";
import { madeBy } from "../../shared/held.ts";
import { GITHUB_LOGIN, identityReads, personOfLogin } from "../../contracts/identity.ts";
import { watchPoint } from "../../shared/points.ts";
import {
  formatRefusals, orbitDevices, personalDevices, transferHost,
  type DeviceFiles, type DeviceInfo, type DeviceSummary, type TeamInfo,
} from "../../contracts/transfer.ts";
import { Refusal, type Context, type Eye, type Tx } from "../../kernel/index.ts";
import { plain, UUID } from "../../shared/old.ts";

const day = 86_400_000, month = 30 * day, silent = 180 * day;
const login = (value: unknown): value is string => typeof value === "string" && GITHUB_LOGIN.test(value);
const date = (value: unknown): value is string => typeof value === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value));
const readsStore = (build: string) => {
  const parts = /^(\d+)\.(\d+)\.(\d+)(?:[+-]|$)/.exec(build);
  return !!parts && (+parts[1]! > 0 || +parts[2]! > 0 || +parts[3]! >= 6);
};
const roots = [
  ["Collaboration", "team/", "state/"],
  ["Agent/collaboration", "", ""],
  ["Collaboration", "", ""],
] as const;

function settings(value: unknown, team: TeamInfo) {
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

function record(value: unknown, name: string) {
  if (!plain(value) || value.schema !== 1 || Object.keys(value).length !== 6 || !login(value.login) ||
    typeof value.device !== "string" || !UUID.test(value.device) || name !== value.login + "--" + value.device + ".json" ||
    typeof value.build !== "string" || !/^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(value.build) || !date(value.at) ||
    typeof value.decisionFormat !== "number" || !Number.isSafeInteger(value.decisionFormat) || value.decisionFormat < 1 || value.decisionFormat > 1000) return;
  return { device: value.device, person: value.login, build: value.build, decisionFormat: value.decisionFormat, seen: value.at };
}

async function earlier(files: DeviceFiles, now: number, members: Set<string>, problems: Set<string>) {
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
  for (const [root, config, state] of roots) {
    const teamPath = root + "/" + config + "team.json", configFile = await read(teamPath);
    if (configFile !== undefined) {
      if (current && current !== JSON.stringify(configFile) || !settings(configFile, team)) problems.add(teamPath);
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
      const row = record(await read(path, true), name);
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
        is: now - seen > silent ? "silent" : "old", recent: now - seen <= month });
    }
  }
  return { team, old };
}

export const mayChangeReport: MayChange<typeof orbitDevices> = (change, by) => recordAccess(
  change.key === by.device && (change.is === "create" || madeBy(change.before.$.made, by) && change.before.$.made.device === by.device)
);

export function deviceReports(context: Context) {
  const solo = context.workspace.kind === "solo";
  const collection = solo ? personalDevices : orbitDevices;
  const files = () => {
    const source = context.use(transferHost).versions;
    if (!source) throw new Refusal("off", transferHost.missing);
    return source;
  };
  const identity = watchPoint(context, identityReads);
  const owner = (person: string, ids: readonly string[], old: ReadonlyMap<string, DeviceInfo>, members: ReadonlySet<string>) => {
    if (solo) return "";
    const name = person.replace(/^gh-/, "");
    if (members.has(name) || ids.some(id => old.has(name + "--" + id + ".json"))) return name;
    const candidates = new Set(members);
    for (const row of old.values()) if (ids.includes(row.device)) candidates.add(row.person);
    const matched = new Set<string>();
    for (const login of candidates) {
      for (const label of [login, personOfLogin(login)]) {
        const byline = identity.now?.byline({ by: { person: label }, device: null, old: { from: "team" } });
        if (byline?.person === person && (byline.sure === "known" || byline.sure === "named")) matched.add(login);
      }
    }
    return matched.size === 1 ? [...matched][0]! : name;
  };
  const returned = async (_: unknown, eye: Eye) => {
    const prior = eye.get(collection, context.device);
    if (solo || !prior?.old.length || !prior.$.last.at) return null;
    const now = context.now(), members = new Set<string>(), { old } = await earlier(files(), now, members, new Set());
    await identity.ready;
    const person = owner(context.me, prior.old, old, members);
    const previous = Math.max(Date.parse(prior.$.last.at), prior.returned ? Date.parse(prior.returned) : 0);
    let latest = previous;
    for (const id of prior.old) {
      const seen = old.get(person + "--" + id + ".json")?.seen;
      if (seen && Date.parse(seen) <= now + day) latest = Math.max(latest, Date.parse(seen));
    }
    return latest > previous ? { revision: prior.$.revision, seen: new Date(latest).toISOString() } : null;
  };
  const announce = (tx: Tx, _: unknown, back: Awaited<ReturnType<typeof returned>>) => {
    const source = files(), device = context.device, prior = tx.get(collection, device);
    if (prior && (prior.$.made.device !== device || prior.$.made.by?.person !== context.me || prior.$.open.length)) {
      throw new Refusal("not-ready", formatRefusals["not-ready"]);
    }
    const raw = source.local(solo ? "orbit-personal-device" : "orbit-identity-device");
    const old = [...prior?.old ?? []];
    if (raw) {
      const match = /^"([0-9a-f-]+)"$/.exec(raw);
      if (match && UUID.test(match[1]!) && !old.includes(match[1]!)) old.push(match[1]!);
    }
    const build = source.build, decisionFormat = 2;
    if (!prior) tx.create(collection, { build, decisionFormat, came: new Date(context.now()).toISOString(), old }, { key: device });
    else if (prior.build !== build || prior.decisionFormat !== decisionFormat || prior.old.length !== old.length || back?.revision === prior.$.revision) {
      tx.expect(prior.$.revision);
      tx.change(collection, device, { build, decisionFormat, old, ...(back?.revision === prior.$.revision && { returned: back.seen }) });
    }
  };
  const summary = async (eye: Eye): Promise<DeviceSummary> => {
    const now = context.now(), problems = new Set<string>(), members = new Set<string>();
    const { team, old } = solo ? { team: null, old: new Map<string, DeviceInfo>() } : await earlier(files(), now, members, problems);
    await identity.ready;
    const devices: DeviceInfo[] = [];
    for (const row of eye.all(collection)) {
      const { made, last, open } = row.$;
      if (!made.by || !last.by || made.by.person !== last.by.person || made.device !== row.device || last.device !== row.device || open.length) {
        problems.add(row.device);
        continue;
      }
      const person = owner(made.by.person, row.old, old, members), here = row.device === context.device;
      if (solo && (!here || made.by.person !== context.me)) continue;
      const seen = last.at ?? row.came ?? null;
      let wentBack = false;
      for (const previous of row.old) {
        const name = person + "--" + previous + ".json", was = old.get(name);
        if (!was) continue;
        if (seen && Date.parse(was.seen!) <= Math.max(Date.parse(seen), row.returned ? Date.parse(row.returned) : 0)) old.delete(name);
        else wentBack = true;
      }
      if (!wentBack) devices.push({ device: row.device, person, here, seen, old: row.old, is: "moved",
        build: row.build, decisionFormat: row.decisionFormat, readsStore: readsStore(row.build),
        recent: here || !seen || now - Date.parse(seen) <= month });
    }
    devices.push(...old.values());
    devices.sort((a, b) => a.person.localeCompare(b.person) || a.device.localeCompare(b.device));
    for (const d of devices) members.add(d.person);
    const names = [...members].sort(), missing = (supports: (one: DeviceInfo) => boolean) => {
      const ready = new Set(devices.filter(supports).map(d => d.person));
      return names.filter(person => !ready.has(person));
    };
    if (team) team.decisionWaiting = missing(d => d.decisionFormat >= 2);
    const blocked = new Set(devices.filter(d => d.recent && !d.readsStore).map(d => d.person));
    const storeWaiting = [...new Set([...missing(d => d.readsStore), ...blocked])].sort();
    return { team, devices, problems: [...problems].sort(), storeWaiting, waiting: missing(d => d.is === "moved") };
  };
  return {
    setDevice: { look: returned, do: announce },
    listDevices: (_: unknown, eye: Eye) => summary(eye),
    async checkFormat({ format }: { format: "decision" | "store" }, eye: Eye) {
      const state = await summary(eye);
      if (format === "decision" && !state.team) throw new Refusal("solo", formatRefusals.solo);
      const waiting = format === "decision" ? state.team!.decisionWaiting : state.storeWaiting;
      if (!state.devices.length || state.problems.length || waiting.length) throw new Refusal("not-ready", formatRefusals["not-ready"]);
      return { ready: true };
    },
  };
}
