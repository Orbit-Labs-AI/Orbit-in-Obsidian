import type { FileSection, FolderEntry, PaneConfig, PaneId } from "../../contracts/split.ts";
import { parentOf } from "../../shared/paths.ts";
import { protectedPath } from "./hidden.ts";

export const FOLDED_ROW_HEIGHT = 36;

export function defaultPanes(workspaceKind: "solo" | "team", agentAvailable = true): readonly PaneConfig[] {
  const base: PaneConfig[] = [
    {
      id: "upper",
      name: { zh: "常用", en: "Pinned" },
      section: "human",
      folders: [],
      order: 0,
      hidden: false,
      catchAll: false,
    },
    {
      id: "middle",
      name: { zh: workspaceKind === "team" ? "团队资料" : "资料", en: workspaceKind === "team" ? "Team" : "Files" },
      section: "human",
      folders: [],
      order: 1,
      hidden: false,
      catchAll: true,
    },
  ];
  if (agentAvailable) {
    base.push({
      id: "agent",
      name: { zh: "Agent", en: "Agent" },
      section: "agent",
      folders: [],
      order: 2,
      hidden: false,
      catchAll: false,
    });
  }
  return base;
}

export interface ResolvedPanes {
  readonly all: readonly PaneConfig[];
  readonly visible: readonly PaneConfig[];
  readonly catchAllId: PaneId;
  readonly forcedVisible: PaneId | null;
  readonly hasAgentPane: boolean;
  readonly agentPaneId: PaneId | null;
  paneFor(path: string, section: FileSection, folder?: boolean): PaneId;
}

/**
 * Computes effective visible panes and catch-all on read from split.panes and localHidden together.
 * Invariant: every non-hidden file belongs to exact one visible pane on every device,
 * even if a person hid one pane locally and a maintainer hid another for the team.
 */
export function resolvePanes(
  configured: readonly PaneConfig[],
  localHidden: Readonly<Record<string, boolean>> = {},
  options: { readonly agentAvailable?: boolean } = {},
): ResolvedPanes {
  const agentAvailable = options.agentAvailable ?? true;
  const source = configured.length ? configured : defaultPanes("solo", agentAvailable);
  const sorted = [...source].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const isVisible = (pane: PaneConfig) =>
    !pane.hidden && !localHidden[pane.id] && (pane.section !== "agent" || agentAvailable);

  const visible: PaneConfig[] = sorted.filter(isVisible);
  const visibleHuman = visible.filter(p => p.section === "human");

  let catchAllId: PaneId;
  let forcedVisible: PaneId | null = null;

  const markedVisible = visibleHuman.find(p => p.catchAll);
  if (markedVisible) {
    catchAllId = markedVisible.id;
  } else if (visibleHuman.length > 0) {
    catchAllId = visibleHuman[0]!.id;
  } else {
    const fallbackHuman =
      sorted.find(p => p.section === "human" && p.catchAll)
      ?? sorted.find(p => p.section === "human")
      ?? defaultPanes("solo", false)[0]!;
    catchAllId = fallbackHuman.id;
    forcedVisible = fallbackHuman.id;
    if (!visible.some(p => p.id === fallbackHuman.id)) {
      visible.push(fallbackHuman);
      visible.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    }
  }

  const visibleAgent = visible.find(p => p.section === "agent") ?? null;
  const folderOwners = new Map<string, PaneId>();
  const agentFolderOwners = new Map<string, PaneId>();

  for (const pane of visible) {
    for (const entry of pane.folders) {
      const top = entry.path.split("/")[0]?.toLowerCase();
      if (!top) continue;
      if (pane.section === "human") {
        if (!folderOwners.has(top)) folderOwners.set(top, pane.id);
      } else {
        if (!agentFolderOwners.has(top)) agentFolderOwners.set(top, pane.id);
      }
    }
  }

  const paneFor = (path: string, section: FileSection, folder = false): PaneId => {
    const slash = path.indexOf("/");
    const top = (slash < 0 ? path : path.slice(0, slash)).toLowerCase();
    const isRootFile = slash < 0 && !folder;
    if (section === "agent") {
      if (!visibleAgent) return catchAllId;
      if (!isRootFile) {
        const specific = agentFolderOwners.get(top);
        if (specific) return specific;
      }
      return visibleAgent.id;
    }
    if (isRootFile) return catchAllId;
    return folderOwners.get(top) ?? catchAllId;
  };

  return {
    all: sorted,
    visible,
    catchAllId,
    forcedVisible,
    hasAgentPane: visibleAgent !== null,
    agentPaneId: visibleAgent?.id ?? null,
    paneFor,
  };
}

export function canKeepCatchAll(
  nextPanes: readonly PaneConfig[],
  localHidden: Readonly<Record<string, boolean>> = {},
): boolean {
  return nextPanes.some(p => p.section === "human" && !p.hidden && !localHidden[p.id]);
}

export function adaptiveMinHeight(sidebarHeight: number, unfoldedCount: number): number {
  const safeCount = Math.max(1, unfoldedCount);
  return Math.max(FOLDED_ROW_HEIGHT, Math.min(140, Math.floor(sidebarHeight / safeCount)));
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

export function unfoldedSizes(grows: readonly number[], total: number): number[] {
  const all = sum(grows);
  return grows.map(value => (all > 0 ? (total * value) / all : 0));
}

export function toPercentWeights(sizes: readonly number[]): number[] | null {
  const all = sum(sizes);
  return all > 0 ? sizes.map(value => Math.min(99.99, Math.max(0.01, (100 * value) / all))) : null;
}

export function neighborOrder(folded: readonly boolean[], index: number): number[] {
  const order: number[] = [];
  for (let i = index + 1; i < folded.length; i += 1) if (!folded[i]) order.push(i);
  for (let i = index - 1; i >= 0; i -= 1) if (!folded[i]) order.push(i);
  return order;
}

export function receiverOf(index: number, folded: readonly boolean[]): number {
  return neighborOrder(folded, index)[0] ?? -1;
}

export function visiblePaneSizes(input: {
  readonly grows: readonly number[];
  readonly folded: readonly boolean[];
  readonly heads: readonly number[];
  readonly total: number;
}): number[] {
  const { grows, folded, heads, total } = input;
  const base = unfoldedSizes(grows, total);
  const out = base.slice();
  folded.forEach((isFolded, i) => {
    if (!isFolded) return;
    out[i] = heads[i] ?? FOLDED_ROW_HEIGHT;
    const recv = receiverOf(i, folded);
    if (recv >= 0) out[recv] = out[recv]! + base[i]! - out[i]!;
  });
  return out;
}

function takeFrom(sizes: number[], order: readonly number[], need: number, min: number): number {
  let left = need;
  let moved = 0;
  for (const idx of order) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, sizes[idx]! - min));
    sizes[idx] = sizes[idx]! - take;
    left -= take;
    moved += take;
  }
  return moved;
}

export function moveBoundary(input: {
  readonly sizes: readonly number[];
  readonly folded: readonly boolean[];
  readonly index: number;
  readonly delta: number;
  readonly min?: number;
}): number[] {
  const { sizes, folded, index, delta } = input;
  const unfoldedCount = folded.filter(f => !f).length;
  const min = input.min ?? adaptiveMinHeight(sum(sizes), unfoldedCount);
  const next = sizes.slice();
  const before: number[] = [];
  const after: number[] = [];
  for (let i = index; i >= 0; i -= 1) if (!folded[i]) before.push(i);
  for (let i = index + 1; i < sizes.length; i += 1) if (!folded[i]) after.push(i);
  if (before.length && after.length && delta !== 0) {
    const donor = delta > 0 ? after : before;
    const target = delta > 0 ? before[0]! : after[0]!;
    next[target] = next[target]! + takeFrom(next, donor, Math.abs(delta), min);
  }
  return next;
}

export function keyboardResizeDelta(key: string, shiftKey: boolean, totalHeight: number): number {
  const step = shiftKey ? 48 : 16;
  switch (key) {
    case "ArrowUp": return -step;
    case "ArrowDown": return step;
    case "PageUp": return -Math.max(80, Math.round(totalHeight * 0.2));
    case "PageDown": return Math.max(80, Math.round(totalHeight * 0.2));
    case "Home": return -totalHeight;
    case "End": return totalHeight;
    default: return 0;
  }
}

/**
 * Collapses a multi-selection to its outermost items so a folder and its descendants
 * are not processed twice in a batch action.
 */
export function outermostPaths(paths: readonly string[]): string[] {
  const unique = [...new Set(paths.map(p => p.replace(/^\/+|\/+$/g, "")).filter(Boolean))];
  unique.sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  const kept: string[] = [];
  for (const path of unique) {
    const low = path.toLowerCase();
    const covered = kept.some(ancestor => {
      const aLow = ancestor.toLowerCase();
      return low === aLow || low.startsWith(`${aLow}/`);
    });
    if (!covered) kept.push(path);
  }
  return kept;
}

export function resolveNewItemFolder(input: {
  readonly requestedFolder?: string;
  readonly activeScope: string | null;
  readonly paneFolders: readonly FolderEntry[];
  readonly archiveFolder: string;
  readonly configDir?: string;
  readonly isProtected?: (path: string) => boolean;
  readonly allowVaultRoot: boolean;
  readonly currentMemberFolder?: string;
}): string {
  const archiveLow = input.archiveFolder.replace(/^\/+|\/+$/g, "").toLowerCase();
  const isBlocked = (folder: string): boolean => {
    if (!folder) return !input.allowVaultRoot;
    const low = folder.toLowerCase();
    if (archiveLow && (low === archiveLow || low.startsWith(`${archiveLow}/`))) return true;
    if (protectedPath(folder, input.configDir)) return true;
    if (input.isProtected?.(folder)) return true;
    return false;
  };

  const candidates = [
    input.requestedFolder?.replace(/^\/+|\/+$/g, "") ?? "",
    input.activeScope?.replace(/^\/+|\/+$/g, "") ?? "",
    ...input.paneFolders.map(entry => entry.path.replace(/^\/+|\/+$/g, "")),
    input.currentMemberFolder?.replace(/^\/+|\/+$/g, "") ?? "",
    "",
  ];
  for (const candidate of candidates) {
    if (candidate === "" && !input.allowVaultRoot) continue;
    if (!isBlocked(candidate)) return candidate;
  }
  return input.allowVaultRoot ? "" : (parentOf(input.currentMemberFolder ?? "") || "");
}
