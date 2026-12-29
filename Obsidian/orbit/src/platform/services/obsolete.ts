import { GITHUB_LOGIN } from "../../contracts/identity.ts";
import type { DeviceInfo, DeviceSummary } from "../../contracts/transfer.ts";
import { compare, deviceSilence, oldTeamLayouts, plain, UUID } from "../../shared/old.ts";

export interface OldFile {
  readonly path: string;
  readonly version: string;
  readonly identity: string;
  readonly modified: number;
  readonly bytes: number;
  readonly linked: boolean;
  readonly text: string;
}

export interface CleanupSource {
  read(signal: AbortSignal, wanted: ReadonlySet<string>): Promise<{ generation: string; files: readonly OldFile[] }>;
  commit(generation: string, selected: readonly Pick<OldFile, "path" | "identity" | "version">[], approve: () => Promise<boolean>, signal: AbortSignal): Promise<boolean>;
}

const strings = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === "string");
const date = (value: unknown) => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) ? Date.parse(value) : NaN;

function snapshot(value: Record<string, unknown>, person: string, now: number) {
  const scope = value.scope;
  return value.observer === person && date(value.observedAt) <= now &&
    Object.keys(value).every(key => ["schema", "observer", "observedAt", "scope", "items", "archived"].includes(key)) &&
    (!("archived" in value) || strings(value.archived)) &&
    plain(scope) && scope.version === 1 && Object.keys(scope).length === 6 &&
    typeof scope.rosterSource === "string" && strings(scope.watchedFolders) && strings(scope.excludedFolders) &&
    Number.isSafeInteger(scope.maxFiles) && Number.isSafeInteger(scope.maxFileBytes) &&
    Array.isArray(value.items) && value.items.every(item => plain(item) && item.kind === "task" &&
      typeof item.id === "string" && plain(item.source) && typeof item.source.path === "string" &&
      typeof item.source.documentHash === "string" && plain(item.values) && strings(item.assignees) &&
      strings(item.heads) && plain(item.conflicts) && Array.isArray(item.history));
}

function allowlist(view: DeviceSummary) {
  const allowed = new Map<string, string | DeviceInfo>();
  if (!view.team || view.problems.length || view.waiting.length || view.storeWaiting.length ||
      !view.devices.some(d => d.here && d.is === "moved") || view.devices.some(d => d.is === "old")) return allowed;
  const moved = view.devices.filter(d => d.is === "moved");
  const people = new Set(moved.map(d => d.person).filter(person => GITHUB_LOGIN.test(person)));
  const active = new Set(moved.flatMap(d => [d.device, ...d.old]));
  for (const [root, , state] of oldTeamLayouts) {
    if (root !== "Collaboration") continue;
    const base = root + "/" + state;
    for (const person of people) allowed.set(base + "index/" + person + ".json", person);
    for (const row of view.devices) {
      if (row.is !== "silent" || row.here || row.recent || !people.has(row.person) || active.has(row.device) || !UUID.test(row.device)) continue;
      allowed.set(base + "devices/" + row.person + "--" + row.device + ".json", row);
    }
  }
  return allowed;
}

function recognized(file: OldFile, row: string | DeviceInfo | undefined, now: number) {
  if (!row || file.linked) return false;
  let value: unknown;
  try { value = JSON.parse(file.text); } catch { return false; }
  if (!plain(value) || value.schema !== 1) return false;
  if (typeof row === "string") return snapshot(value, row, now);
  return Object.keys(value).length === 6 && value.device === row.device && value.login === row.person &&
    value.build === row.build && value.decisionFormat === row.decisionFormat && now - date(row.seen) > deviceSilence &&
    date(value.at) <= date(row.seen) && now - file.modified > deviceSilence;
}

export async function reviewCleanup(source: CleanupSource, view: DeviceSummary, now: number, signal: AbortSignal) {
  const allowed = allowlist(view), wanted = new Set(allowed.keys());
  const inspect = async (stop: AbortSignal) => {
    const { generation, files } = await source.read(stop, wanted);
    const selected = files.filter(file => recognized(file, allowed.get(file.path), now)).sort((a, b) => compare(a.path, b.path))
      .map(({ path, identity, version, bytes }) => ({ path, identity, version, bytes }));
    return { generation, selected, stamp: JSON.stringify(selected) };
  };
  const { generation, selected, stamp } = await inspect(signal);
  const files = selected.map(({ path, bytes }) => ({ path, bytes }));
  return {
    files,
    async commit(authorized: () => Promise<boolean>, stop: AbortSignal) {
      if (!selected.length || stop.aborted) return false;
      return source.commit(generation, selected, async () => {
        const current = await inspect(stop);
        return current.generation === generation && current.stamp === stamp && await authorized() && !stop.aborted;
      }, stop);
    },
  };
}
