import type {
  AgentItemKind, FileSection, HiddenBy, ItemDecoration, PaneConfig, PaneId, SortOrder,
} from "../../contracts/split.ts";
import type { FileInfo } from "../../kernel/index.ts";
import type { Classifier } from "./classifier.ts";
import { hasHiddenExtension, hiddenVisibility, isHiddenPath, parentOf } from "./hidden.ts";
import type { ResolvedPanes } from "./panes.ts";
import { newestFirst, type CompiledRuleSet } from "./rules.ts";

export interface SplitTreeRow {
  readonly path: string;
  readonly name: string;
  readonly parentPath: string | null;
  readonly folder: boolean;
  readonly section: FileSection;
  readonly kind: AgentItemKind | null;
  readonly pane: PaneId;
  readonly changed: number;
  readonly bytes: number;
  readonly decoration: ItemDecoration | null;
}

export interface PaneListing {
  readonly pane: PaneConfig;
  readonly rows: readonly SplitTreeRow[];
  readonly topFolders: readonly string[];
  readonly hiddenLogs: number;
  readonly hiddenAgentNotes: number;
}

export interface SplitStats {
  readonly humanCount: number;
  readonly agentCount: number;
  readonly logCount: number;
  readonly agentNoteCount: number;
  readonly hiddenCount: number;
}

export interface ListingInput {
  readonly files: readonly FileInfo[];
  readonly classifier: Classifier;
  readonly resolved: ResolvedPanes;
  readonly unified: boolean;
  readonly hiddenExtensions: ReadonlySet<string>;
  readonly desktop: boolean;
  readonly showHidden: boolean;
  readonly hiddenRules: CompiledRuleSet;
  readonly configDir: string;
  readonly reveals: ReadonlySet<string>;
  readonly scopeByPane: Readonly<Record<string, string | null>>;
  readonly sortByPane: Readonly<Record<string, SortOrder>>;
  readonly newestByPane: Readonly<Record<string, boolean>>;
  readonly search?: string;
  readonly decorate?: (path: string, isFolder: boolean) => ItemDecoration | null;
}

export function revealKey(kind: AgentItemKind, pane: PaneId | null, folder: string | null): string {
  return `${kind}:${pane ?? "*"}:${folder ?? "*"}`;
}

export function isKindRevealed(reveals: ReadonlySet<string>, kind: AgentItemKind, pane: PaneId, path: string): boolean {
  if (reveals.has(revealKey(kind, null, null)) || reveals.has(revealKey(kind, pane, null))) return true;
  let cur = parentOf(path);
  while (cur) {
    if (reveals.has(revealKey(kind, null, cur)) || reveals.has(revealKey(kind, pane, cur))) return true;
    cur = parentOf(cur);
  }
  return false;
}

export function visibilityOf(
  path: string,
  folder: boolean,
  section: FileSection,
  kind: AgentItemKind | null,
  pane: PaneId,
  input: Pick<ListingInput, "hiddenExtensions" | "desktop" | "showHidden" | "hiddenRules" | "configDir" | "reveals" | "resolved">,
): { readonly visible: boolean; readonly hiddenBy: HiddenBy } {
  if (!folder && hasHiddenExtension(path, input.hiddenExtensions)) {
    return { visible: false, hiddenBy: "extension" };
  }
  if (isHiddenPath(path)) {
    if (!input.desktop) return { visible: false, hiddenBy: "dot-off" };
    const vis = hiddenVisibility(path, input.hiddenRules, input.configDir, input.showHidden);
    if (!vis.shown) {
      if (vis.by === "protected" || vis.by === "unsafe") return { visible: false, hiddenBy: "dot-protected" };
      if (vis.by === "line") return { visible: false, hiddenBy: "dot-rule" };
      return { visible: false, hiddenBy: "dot-off" };
    }
  }
  if (kind && section === "human" && input.resolved.hasAgentPane && !isKindRevealed(input.reveals, kind, pane, path)) {
    return { visible: false, hiddenBy: "collapsed-kind" };
  }
  return { visible: true, hiddenBy: "shown" };
}

function compareRows(a: SplitTreeRow, b: SplitTreeRow, order: SortOrder): number {
  if (a.folder !== b.folder) return a.folder ? -1 : 1;
  switch (order) {
    case "alphabetical":
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) || (a.name < b.name ? -1 : 1);
    case "alphabeticalReverse":
      return b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: "base" }) || (b.name < a.name ? -1 : 1);
    case "byModifiedTime":
      return (b.changed - a.changed) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    case "byModifiedTimeReverse":
      return (a.changed - b.changed) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    case "byCreatedTime":
      return (b.changed - a.changed) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    case "byCreatedTimeReverse":
      return (a.changed - b.changed) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  }
}

export function sortTreeRows(rows: readonly SplitTreeRow[], order: SortOrder, applyNewestFirst: boolean): SplitTreeRow[] {
  const byParent = new Map<string, SplitTreeRow[]>();
  for (const row of rows) {
    const key = row.parentPath ?? "";
    let list = byParent.get(key);
    if (!list) {
      list = [];
      byParent.set(key, list);
    }
    list.push(row);
  }

  for (const [key, group] of byParent) {
    group.sort((a, b) => compareRows(a, b, order));
    if (applyNewestFirst && (order === "alphabetical" || order === "alphabeticalReverse")) {
      byParent.set(key, newestFirst(group, r => r.folder, r => r.name));
    }
  }

  const out: SplitTreeRow[] = [];
  const emitted = new Set<string>();
  const visit = (parent: string) => {
    const group = byParent.get(parent);
    if (!group) return;
    for (const row of group) {
      if (emitted.has(row.path)) continue;
      emitted.add(row.path);
      out.push(row);
      if (row.folder) visit(row.path);
    }
  };
  visit("");
  for (const row of rows) {
    if (!emitted.has(row.path)) {
      emitted.add(row.path);
      out.push(row);
    }
  }
  return out;
}

export function buildListings(input: ListingInput): {
  readonly panes: readonly PaneListing[];
  readonly stats: SplitStats;
} {
  const { files, classifier, resolved, unified } = input;
  const searchLow = input.search?.trim().toLowerCase() ?? "";

  let humanCount = 0;
  let agentCount = 0;
  let logCount = 0;
  let agentNoteCount = 0;
  let hiddenCount = 0;

  const paneBuckets = new Map<PaneId, {
    pane: PaneConfig;
    rows: SplitTreeRow[];
    foldersNeeded: Set<string>;
    topFolders: Set<string>;
    hiddenLogs: number;
    hiddenAgentNotes: number;
  }>();

  const effectivePanes = unified
    ? [resolved.visible.find(p => p.id === resolved.catchAllId) ?? resolved.visible[0]!]
    : resolved.visible;

  for (const pane of effectivePanes) {
    paneBuckets.set(pane.id, {
      pane,
      rows: [],
      foldersNeeded: new Set(),
      topFolders: new Set(),
      hiddenLogs: 0,
      hiddenAgentNotes: 0,
    });
  }

  const folderInfo = new Map<string, FileInfo>();
  for (const file of files) {
    if (file.folder) folderInfo.set(file.path, file);
  }

  for (const file of files) {
    if (file.folder) continue;
    const section = classifier.sectionOf(file.path, false);
    const kind = classifier.kindOf(file.path, false);
    const targetPane = unified ? effectivePanes[0]!.id : resolved.paneFor(file.path, section);
    const vis = visibilityOf(file.path, false, section, kind, targetPane, input);

    if (kind === "record") logCount += 1;
    else if (kind === "audit") agentNoteCount += 1;

    if (!vis.visible) {
      if (vis.hiddenBy === "collapsed-kind") {
        const bucket = paneBuckets.get(targetPane);
        if (bucket) {
          if (kind === "record") bucket.hiddenLogs += 1;
          else if (kind === "audit") bucket.hiddenAgentNotes += 1;
        }
      } else {
        hiddenCount += 1;
      }
      continue;
    }

    if (section === "human") humanCount += 1;
    else agentCount += 1;

    const bucket = paneBuckets.get(targetPane);
    if (!bucket) continue;

    const slash = file.path.indexOf("/");
    if (slash > 0) bucket.topFolders.add(file.path.slice(0, slash));

    const scope = unified ? null : (input.scopeByPane[targetPane] ?? null);
    if (scope && file.path !== scope && !file.path.startsWith(`${scope}/`)) continue;

    const name = file.path.slice(file.path.lastIndexOf("/") + 1);
    if (searchLow && !file.path.toLowerCase().includes(searchLow)) continue;

    const rawParent = parentOf(file.path);
    const parentPath = scope && rawParent === scope ? null : (rawParent || null);
    bucket.rows.push({
      path: file.path,
      name,
      parentPath,
      folder: false,
      section,
      kind,
      pane: targetPane,
      changed: file.changed,
      bytes: file.bytes,
      decoration: input.decorate?.(file.path, false) ?? null,
    });

    let anc = rawParent;
    while (anc && anc !== scope) {
      if (bucket.foldersNeeded.has(anc)) break;
      bucket.foldersNeeded.add(anc);
      anc = parentOf(anc);
    }
  }

  for (const file of files) {
    if (!file.folder) continue;
    const section = classifier.sectionOf(file.path, true);
    const kind = classifier.kindOf(file.path, true);
    const targetPane = unified ? effectivePanes[0]!.id : resolved.paneFor(file.path, section);
    const vis = visibilityOf(file.path, true, section, kind, targetPane, input);
    if (!vis.visible) continue;
    const bucket = paneBuckets.get(targetPane);
    if (!bucket) continue;
    const slash = file.path.indexOf("/");
    bucket.topFolders.add(slash > 0 ? file.path.slice(0, slash) : file.path);
    const scope = unified ? null : (input.scopeByPane[targetPane] ?? null);
    if (scope && !file.path.startsWith(`${scope}/`)) continue;
    if (searchLow && !file.path.toLowerCase().includes(searchLow) && !bucket.foldersNeeded.has(file.path)) continue;
    bucket.foldersNeeded.add(file.path);
  }

  const panes: PaneListing[] = [];
  for (const bucket of paneBuckets.values()) {
    const scope = unified ? null : (input.scopeByPane[bucket.pane.id] ?? null);
    const existingRowPaths = new Set(bucket.rows.map(r => r.path));
    for (const folderPath of bucket.foldersNeeded) {
      if (existingRowPaths.has(folderPath) || folderPath === scope) continue;
      const info = folderInfo.get(folderPath);
      const rawParent = parentOf(folderPath);
      const parentPath = scope && rawParent === scope ? null : (rawParent || null);
      const name = folderPath.slice(folderPath.lastIndexOf("/") + 1);
      bucket.rows.push({
        path: folderPath,
        name,
        parentPath,
        folder: true,
        section: classifier.sectionOf(folderPath, true),
        kind: classifier.kindOf(folderPath, true),
        pane: bucket.pane.id,
        changed: info?.changed ?? 0,
        bytes: 0,
        decoration: input.decorate?.(folderPath, true) ?? null,
      });
    }

    const order = input.sortByPane[bucket.pane.id] ?? "alphabetical";
    const applyNewest = input.newestByPane[bucket.pane.id] ?? true;
    const sortedRows = sortTreeRows(bucket.rows, order, applyNewest);
    const topFolders = [...bucket.topFolders].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));

    panes.push({
      pane: bucket.pane,
      rows: sortedRows,
      topFolders,
      hiddenLogs: bucket.hiddenLogs,
      hiddenAgentNotes: bucket.hiddenAgentNotes,
    });
  }

  return {
    panes,
    stats: { humanCount, agentCount, logCount, agentNoteCount, hiddenCount },
  };
}
