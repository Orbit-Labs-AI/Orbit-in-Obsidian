import type { SourceId, VersionInfo, VersionMark } from "../../contracts/history.ts";
import { isDay, localDay } from "../../shared/day.ts";
import { FileText } from "../../shared/markdown/text.ts";
import { dayWords, type Words } from "../../ui/index.ts";

export type TimeRange = "all" | "24h" | "7d" | "30d";
export type CompareMode = "previous" | "now";
export type DiffLayout = "auto" | "inline" | "split";

export interface HistoryFilters {
  readonly onlyNew: boolean;
  readonly range: TimeRange;
  readonly person: string | null;
  readonly source: SourceId | null;
  readonly hideProperties: boolean;
}

export interface DisplayRow {
  readonly id: string;
  readonly primary: VersionInfo;
  readonly folded: readonly VersionInfo[];
  readonly foldReason: "same-text" | "session" | null;
  readonly marks: readonly VersionMark[];
  readonly hasNew: boolean;
  readonly expanded: boolean;
}

export interface SplitNote {
  readonly head: string;
  readonly body: string;
  readonly keys: readonly string[];
}

export interface PropertyAnalysis {
  readonly propertiesOnly: boolean;
  readonly changedKeys: readonly string[];
  readonly beforeBody: string;
  readonly afterBody: string;
}

export const DEFAULT_FILTERS: HistoryFilters = {
  onlyNew: false,
  range: "all",
  person: null,
  source: null,
  hideProperties: false,
};

const SESSION_WINDOW_MS = 30 * 60 * 1000;

function sessionOf(version: VersionInfo) {
  if (version.source !== "git" || !version.message) return null;
  for (const match of version.message.matchAll(/^Orbit-Editing: ([0-9a-f]{12}) ([^\s#]+)(?:#\S*)?\r?$/gm)) {
    try {
      if (decodeURIComponent(match[2]!) === version.path) return match[1]!;
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
    }
  }
  return null;
}
const DAY_MS = 86_400_000;

export function authorKeyOf(by: VersionInfo["by"]): string | null {
  if (!by) return null;
  const email = by.email.trim().toLowerCase();
  if (email) return email;
  const name = by.name.trim().toLowerCase();
  return name || null;
}

export function authorLabelOf(by: VersionInfo["by"]): string {
  if (!by) return "";
  return by.name.trim() || by.email.trim();
}

export function splitFrontmatter(raw: string): SplitNote {
  const text = new FileText(raw).text;
  if (!text.startsWith("---\n") && text !== "---") {
    return { head: "", body: text, keys: [] };
  }
  const lines = text.split("\n");
  let end = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i] === "---" || lines[i] === "...") {
      end = i;
      break;
    }
  }
  if (end < 0) return { head: "", body: text, keys: [] };
  const headLines = lines.slice(1, end);
  const keys: string[] = [];
  for (const line of headLines) {
    const match = line.match(/^([A-Za-z0-9_.-]+):/);
    if (match?.[1]) keys.push(match[1]);
  }
  const head = lines.slice(0, end + 1).join("\n") + (end + 1 < lines.length ? "\n" : "");
  const body = lines.slice(end + 1).join("\n");
  return { head, body, keys };
}

function parseFrontmatterMap(head: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!head) return map;
  const lines = head.split("\n");
  let currentKey: string | null = null;
  let currentLines: string[] = [];
  const flush = () => {
    if (currentKey !== null) map.set(currentKey, currentLines.join("\n"));
  };
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line === "---" || line === "...") break;
    const match = line.match(/^([A-Za-z0-9_.-]+):(.*)$/);
    if (match?.[1]) {
      flush();
      currentKey = match[1];
      currentLines = [match[2] ?? ""];
    } else if (currentKey !== null) {
      currentLines.push(line);
    }
  }
  flush();
  return map;
}

export function analyzeProperties(beforeRaw: string, afterRaw: string): PropertyAnalysis {
  const before = splitFrontmatter(beforeRaw);
  const after = splitFrontmatter(afterRaw);
  const beforeMap = parseFrontmatterMap(before.head);
  const afterMap = parseFrontmatterMap(after.head);
  const allKeys = new Set<string>([...beforeMap.keys(), ...afterMap.keys()]);
  const changedKeys: string[] = [];
  for (const key of allKeys) {
    if (beforeMap.get(key) !== afterMap.get(key)) changedKeys.push(key);
  }
  const propertiesOnly = before.body === after.body && before.head !== after.head;
  return {
    propertiesOnly,
    changedKeys,
    beforeBody: before.body,
    afterBody: after.body,
  };
}

export function rangeCutoffMs(range: TimeRange, nowMs: number): number | null {
  if (range === "24h") return nowMs - DAY_MS;
  if (range === "7d") return nowMs - 7 * DAY_MS;
  if (range === "30d") return nowMs - 30 * DAY_MS;
  return null;
}

export function filterVersions(
  versions: readonly VersionInfo[],
  filters: HistoryFilters,
  nowMs: number,
  isTeam: boolean,
): VersionInfo[] {
  const cutoff = rangeCutoffMs(filters.range, nowMs);
  const personFilter = isTeam ? filters.person : null;
  return versions.filter(item => {
    if (filters.onlyNew && !item.isNew) return false;
    if (filters.source && item.source !== filters.source) return false;
    if (personFilter && authorKeyOf(item.by) !== personFilter) return false;
    if (cutoff !== null) {
      const atMs = Date.parse(item.at);
      if (Number.isFinite(atMs) && atMs < cutoff) return false;
    }
    return true;
  });
}

export function availablePeople(versions: readonly VersionInfo[]): readonly { readonly key: string; readonly label: string; readonly count: number }[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const item of versions) {
    const key = authorKeyOf(item.by);
    if (!key) continue;
    const label = authorLabelOf(item.by);
    const existing = counts.get(key);
    if (existing) existing.count += 1;
    else counts.set(key, { label, count: 1 });
  }
  return [...counts.entries()]
    .map(([key, info]) => ({ key, label: info.label, count: info.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function attachVersionMarks(
  versions: readonly VersionInfo[],
  textVersions: ReadonlyMap<string, string>,
  marks: readonly VersionMark[],
): Map<string, VersionMark[]> {
  const byVersionId = new Map<string, VersionMark[]>();
  if (!versions.length || !marks.length) return byVersionId;

  const byTextHash = new Map<string, string>();
  for (const v of versions) {
    const hash = textVersions.get(v.id);
    if (hash && !byTextHash.has(hash)) byTextHash.set(hash, v.id);
  }

  const parsedTimes = versions.map(v => ({ id: v.id, atMs: Date.parse(v.at) || 0 }));

  for (const mark of marks) {
    let targetId: string | undefined;
    if (mark.version) {
      targetId = byTextHash.get(mark.version);
    }
    if (!targetId) {
      const markMs = Date.parse(mark.at) || 0;
      const matched = parsedTimes.find(entry => entry.atMs <= markMs) ?? parsedTimes[parsedTimes.length - 1];
      targetId = matched?.id;
    }
    if (!targetId) continue;
    const bucket = byVersionId.get(targetId) ?? [];
    bucket.push(mark);
    byVersionId.set(targetId, bucket);
  }

  return byVersionId;
}

export interface BuildRowsOptions {
  readonly textVersions?: ReadonlyMap<string, string>;
  readonly marks?: readonly VersionMark[];
  readonly expandedIds?: ReadonlySet<string>;
}

export function buildDisplayRows(
  versions: readonly VersionInfo[],
  options: BuildRowsOptions = {},
): DisplayRow[] {
  const textVersions = options.textVersions ?? new Map<string, string>();
  const marksMap = attachVersionMarks(versions, textVersions, options.marks ?? []);
  const expandedIds = options.expandedIds ?? new Set<string>();
  const groups: { primary: VersionInfo; folded: VersionInfo[]; reason: "same-text" | "session" | null }[] = [];

  for (const item of versions) {
    const last = groups[groups.length - 1];
    if (!last) {
      groups.push({ primary: item, folded: [], reason: null });
      continue;
    }
    const prevHash = textVersions.get(last.primary.id);
    const curHash = textVersions.get(item.id);
    const sameText = Boolean(prevHash && curHash && prevHash === curHash);

    const prevAuthor = authorKeyOf(last.primary.by);
    const curAuthor = authorKeyOf(item.by);
    const previous = last.folded.at(-1) ?? last.primary;
    const priorSession = sessionOf(previous), currentSession = sessionOf(item);
    const prevMs = Date.parse(previous.at);
    const curMs = Date.parse(item.at);
    const withinSession = Boolean(
      prevAuthor && curAuthor && prevAuthor === curAuthor
      && last.primary.isNew === item.isNew
      && Number.isFinite(prevMs) && Number.isFinite(curMs)
      && localDay(prevMs) === localDay(curMs)
      && (priorSession || currentSession ? priorSession === currentSession : Math.abs(prevMs - curMs) <= SESSION_WINDOW_MS)
      && !(marksMap.get(item.id)?.length),
    );

    if (sameText && (!last.reason || last.reason === "same-text")) {
      last.folded.push(item);
      last.reason = "same-text";
    } else if (withinSession && (!last.reason || last.reason === "session")) {
      last.folded.push(item);
      last.reason = "session";
    } else {
      groups.push({ primary: item, folded: [], reason: null });
    }
  }

  const out: DisplayRow[] = [];
  for (const group of groups) {
    const expanded = group.folded.length > 0 && expandedIds.has(group.primary.id);
    const allInGroup = [group.primary, ...group.folded];
    if (!expanded) {
      const combinedMarks = allInGroup.flatMap(v => marksMap.get(v.id) ?? []);
      out.push({
        id: group.primary.id,
        primary: group.primary,
        folded: group.folded,
        foldReason: group.reason,
        marks: combinedMarks,
        hasNew: allInGroup.some(v => v.isNew),
        expanded: false,
      });
    } else {
      out.push({
        id: group.primary.id,
        primary: group.primary,
        folded: group.folded,
        foldReason: group.reason,
        marks: marksMap.get(group.primary.id) ?? [],
        hasNew: group.primary.isNew,
        expanded: true,
      });
      for (const child of group.folded) {
        out.push({
          id: child.id,
          primary: child,
          folded: [],
          foldReason: null,
          marks: marksMap.get(child.id) ?? [],
          hasNew: child.isNew,
          expanded: false,
        });
      }
    }
  }
  return out;
}

export function previousVersionOf(selectedId: string, versions: readonly VersionInfo[]): VersionInfo | null {
  const index = versions.findIndex(item => item.id === selectedId);
  if (index < 0 || index + 1 >= versions.length) return null;
  return versions[index + 1]!;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

export function dayKeyOf(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "0000-00-00";
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function dayLabelOf(dayKey: string, nowMs: number): Words {
  const today = new Date(nowMs);
  const todayKey = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
  if (dayKey === todayKey) return ["今天", "Today"];
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${pad2(yesterday.getMonth() + 1)}-${pad2(yesterday.getDate())}`;
  if (dayKey === yesterdayKey) return ["昨天", "Yesterday"];
  return isDay(dayKey) ? dayWords(dayKey, todayKey) : [dayKey, dayKey];
}

/** The rows stand below their day, so only the clock is said. */
export function clockOf(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "" : `${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
}

export function buildDayGroups(
  rows: readonly DisplayRow[],
  nowMs: number,
): readonly { readonly id: string; readonly name: Words }[] {
  const seen = new Set<string>();
  const groups: { readonly id: string; readonly name: Words }[] = [];
  for (const row of rows) {
    const id = dayKeyOf(row.primary.at);
    if (seen.has(id)) continue;
    seen.add(id);
    groups.push({ id, name: dayLabelOf(id, nowMs) });
  }
  return groups;
}

export function folderOf(notePath: string): string {
  const slash = notePath.lastIndexOf("/");
  return slash < 0 ? "" : notePath.slice(0, slash);
}

export function copyNoteTitle(notePath: string, atIso: string, attempt = 0): string {
  const leaf = notePath.slice(notePath.lastIndexOf("/") + 1).replace(/\.md$/i, "") || "Note";
  const ms = Date.parse(atIso);
  let stamp = "copy";
  if (Number.isFinite(ms)) {
    const d = new Date(ms);
    stamp = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}-${pad2(d.getMinutes())}`;
  }
  const base = `${leaf} (${stamp})`;
  return attempt > 0 ? `${base} ${attempt + 1}` : base;
}

export function findUndoKeptId(
  before: readonly VersionInfo[],
  after: readonly VersionInfo[],
): string | null {
  const seen = new Set(before.filter(v => v.source === "kept").map(v => v.id));
  for (const item of after) {
    if (item.source === "kept" && !seen.has(item.id)) return item.id;
  }
  return null;
}
