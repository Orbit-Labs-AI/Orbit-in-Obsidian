import type { DeviceSummary } from "../../contracts/transfer.ts";
import { compare, deviceSilence, oldTeamLayouts, plain, UUID } from "../../shared/old.ts";

export interface OldFile {
  readonly path: string;
  readonly identity: string;
  readonly modified: number;
  readonly bytes: number;
  readonly linked: boolean;
  readonly text: string;
}

export interface CleanupSource {
  read(signal: AbortSignal): Promise<{ generation: string; files: readonly OldFile[] }>;
  commit(generation: string, paths: readonly string[], approve: () => Promise<boolean>, signal: AbortSignal): Promise<boolean>;
}

export const retiredFolders = oldTeamLayouts.flatMap(([root, , state]) => ["index", "devices"].map(name => root + "/" + state + name));
const folder = /^(.+\/(index|devices))\/([^/]+)\.json$/;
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

function candidates(view: DeviceSummary, files: readonly OldFile[], now: number) {
  if (!view.team || view.problems.length || view.waiting.length || view.storeWaiting.length ||
      !view.devices.some(d => d.here && d.is === "moved") || view.devices.some(d => d.is === "old")) return [];
  const moved = view.devices.filter(d => d.is === "moved");
  const people = new Set(moved.map(d => d.person));
  const active = new Set(moved.flatMap(d => [d.device, ...d.old]));
  const silent = new Map(view.devices.filter(d => d.is === "silent" && !d.here && !d.recent && !active.has(d.device))
    .map(d => [d.person + "--" + d.device, d]));
  return files.flatMap(file => {
    const match = folder.exec(file.path), name = match?.[3];
    if (!match || !name || !retiredFolders.includes(match[1]!) || file.linked) return [];
    let value: unknown;
    try { value = JSON.parse(file.text); } catch { return []; }
    if (!plain(value) || value.schema !== 1) return [];
    if (match[2] === "index") return people.has(name) && snapshot(value, name, now) ? [file] : [];
    const row = silent.get(name);
    if (!row || !people.has(row.person) || !UUID.test(row.device) || Object.keys(value).length !== 6 ||
        value.device !== row.device || value.login !== row.person || value.build !== row.build ||
        value.decisionFormat !== row.decisionFormat || !(now - date(row.seen) > deviceSilence) || !(date(value.at) <= date(row.seen)) ||
        !(now - file.modified > deviceSilence)) return [];
    return [file];
  }).sort((a, b) => compare(a.path, b.path));
}

export async function reviewCleanup(source: CleanupSource, view: DeviceSummary, now: number, signal: AbortSignal) {
  const inspect = async (stop: AbortSignal) => {
    const { generation, files } = await source.read(stop);
    const selected = candidates(view, files, now);
    return { generation, selected, stamp: JSON.stringify(selected.map(file => [file.path, file.identity, file.bytes, file.modified])) };
  };
  const { generation, selected, stamp } = await inspect(signal);
  const files = selected.map(({ path, bytes }) => ({ path, bytes }));
  const paths = files.map(file => file.path);
  return {
    files,
    async commit(authorized: () => Promise<boolean>, stop: AbortSignal) {
      if (!paths.length || stop.aborted) return false;
      return source.commit(generation, paths, async () => {
        const current = await inspect(stop);
        return current.generation === generation && current.stamp === stamp && await authorized() && !stop.aborted;
      }, stop);
    },
  };
}
