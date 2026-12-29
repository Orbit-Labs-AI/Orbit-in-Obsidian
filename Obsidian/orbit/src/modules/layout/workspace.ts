import { type SidebarSnapshot, type StartupEntry } from "../../contracts/layout.ts";
import { digest } from "../../kernel/index.ts";

export const CLOSED_BY_DEFAULT: readonly string[] = ["backlink", "outgoing-link", "outline", "footnotes", "tag"];
export const RIBBON_ALIASES: Readonly<Record<string, string>> = {
  "orbit-notify:Orbit 通知": "orbit-notify:Orbit Notify",
  "orbit-notify:Orbit notifications": "orbit-notify:Orbit Notify",
  "orbit-board:打开 Orbit 看板": "orbit-board:Orbit Board",
  "orbit-board:Open Orbit Board": "orbit-board:Orbit Board",
};

const PAGE_KEYS = new Set(["file", "path", "note", "paths", "files"]);
const VOLATILE_KEYS = new Set([...PAGE_KEYS, "query", "searchQuery", "showSearch"]);
const CAPTURED_KEYS = ["id", "type", "direction", "width", "collapsed", "currentTab", "pinned", "group"];
export const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const uniqueStrings = (values: readonly unknown[]): string[] => [...new Set(values.filter((v): v is string => typeof v === "string" && v.length > 0))];

export const canonicalRibbonKey = (id: string): string => Object.hasOwn(RIBBON_ALIASES, id) ? RIBBON_ALIASES[id]! : id;

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  return isObj(value) ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonicalValue(value[k])])) : value;
}

export const snapshotDigest = (sidebars: SidebarSnapshot | undefined, startupViews: readonly StartupEntry[] = []): string =>
  digest(JSON.stringify(canonicalValue({ sidebars: sidebars ?? null, startupViews }))).slice(0, 24);

export const leafType = (node: unknown): string | null =>
  isObj(node) && node.type === "leaf" && isObj(node.state) && typeof node.state.type === "string" ? node.state.type : null;

export function walkTree(node: unknown, visit: (n: Record<string, unknown>) => boolean | void): void {
  if (!isObj(node) || visit(node) === false) return;
  if (Array.isArray(node.children)) for (const child of node.children) walkTree(child, visit);
}

export function withoutTabs(node: unknown, types: readonly string[]): unknown {
  if (!isObj(node)) return node;
  const drop = new Set(types);
  const walk = (item: unknown): unknown => {
    if (!isObj(item)) return item;
    if (!Array.isArray(item.children)) return { ...item };
    const children = item.children.filter(child => { const type = leafType(child); return type === null || !drop.has(type); }).map(walk);
    const out: Record<string, unknown> = { ...item, children };
    if (typeof out.currentTab === "number" && out.currentTab >= children.length) out.currentTab = Math.max(0, children.length - 1);
    return out;
  };
  return walk(node);
}

function stripPage(value: unknown): { readonly value: unknown; readonly namedPage: boolean } {
  if (Array.isArray(value)) {
    let namedPage = false;
    const items = value.map(item => {
      const next = stripPage(item);
      if (next.namedPage) namedPage = true;
      return next.value;
    });
    return { value: items, namedPage };
  }
  if (!isObj(value)) return { value, namedPage: false };
  let namedPage = false;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (PAGE_KEYS.has(key)) {
      if ((typeof item === "string" && item !== "") || (Array.isArray(item) && item.length > 0)) namedPage = true;
      continue;
    }
    if (VOLATILE_KEYS.has(key)) continue;
    const next = stripPage(item);
    if (next.namedPage) namedPage = true;
    if (isObj(item) && isObj(next.value) && Object.keys(item).length > 0 && Object.keys(next.value).length === 0) continue;
    out[key] = next.value;
  }
  return { value: out, namedPage };
}

function projectNode(node: unknown): Record<string, unknown> | null {
  if (!isObj(node)) return null;
  const out: Record<string, unknown> = {};
  for (const key of CAPTURED_KEYS) if (node[key] !== undefined) out[key] = node[key];
  if (Array.isArray(node.children)) out.children = node.children.map(projectNode).filter(Boolean);
  if (isObj(node.state)) {
    const nested = isObj(node.state.state) ? node.state.state : null;
    const cleaned = nested ? stripPage(nested) : null;
    const title = cleaned?.namedPage && node.state.title !== undefined ? { title: node.state.type } : {};
    out.state = { ...node.state, ...title, ...(cleaned ? { state: cleaned.value } : {}) };
  }
  return out;
}

export function hasGhostLeaf(snapshot: Pick<SidebarSnapshot, "left" | "right"> | null | undefined): boolean {
  if (!snapshot) return false;
  let found = false;
  const scan = (n: Record<string, unknown>) => {
    if (isObj(n.state) && (n.state.icon === "lucide-ghost" || n.state.icon === "ghost")) { found = true; return false; }
  };
  walkTree(snapshot.left, scan);
  if (!found) walkTree(snapshot.right, scan);
  return found;
}

export function captureSidebars(layout: Record<string, unknown> | null, exact = false): SidebarSnapshot | null {
  if (!isObj(layout) || !isObj(layout.left) || !isObj(layout.right)) return null;
  const rawRibbon = isObj(layout["left-ribbon"]) && isObj(layout["left-ribbon"].hiddenItems) ? layout["left-ribbon"].hiddenItems : {};
  const ribbonHidden: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(rawRibbon)) ribbonHidden[canonicalRibbonKey(key)] = val === true;
  return {
    schema: 2, form: "computer",
    left: (exact ? clone(layout.left) : projectNode(layout.left)) as SidebarSnapshot["left"],
    right: (exact ? clone(layout.right) : projectNode(layout.right)) as SidebarSnapshot["right"],
    ribbonHidden,
  };
}

/** What the team gets of somebody's sidebars: the panels, without the page or the search that stood in them. */
export const forTeam = ({ left, right, ...rest }: SidebarSnapshot): SidebarSnapshot =>
  ({ ...rest, left: projectNode(left) as SidebarSnapshot["left"], right: projectNode(right) as SidebarSnapshot["right"] });

function keepOwnSizes(sidebar: unknown, own: unknown): unknown {
  const sizes = new Map<string, unknown>();
  walkTree(own, n => { if (typeof n.id === "string" && n.dimension !== undefined) sizes.set(n.id, n.dimension); });
  walkTree(sidebar, n => { delete n.dimension; if (typeof n.id === "string" && sizes.has(n.id)) n.dimension = sizes.get(n.id); });
  return sidebar;
}

export function mergeDeviceTabs(teamSide: unknown, ownSide: unknown, deviceTabs: readonly string[] = CLOSED_BY_DEFAULT): unknown {
  if (!isObj(teamSide)) return teamSide;
  const drop = new Set(deviceTabs);
  const next = withoutTabs(teamSide, deviceTabs);
  const groupsOf = (root: unknown): Record<string, unknown>[] => {
    const out: Record<string, unknown>[] = [];
    walkTree(root, n => { if (n.type === "tabs") { out.push(n); return false; } });
    return out;
  };
  const nextGroups = groupsOf(next);
  if (!nextGroups.length) return next;
  groupsOf(ownSide).forEach((group, idx) => {
    const slot = nextGroups[Math.min(idx, nextGroups.length - 1)]!;
    const extras = (Array.isArray(group.children) ? group.children : [])
      .filter(child => { const type = leafType(child); return type !== null && drop.has(type); })
      .map(child => clone(child));
    if (extras.length) slot.children = [...(Array.isArray(slot.children) ? slot.children : []), ...extras];
  });
  return next;
}

export function mergeRibbonHidden(
  device: Readonly<Record<string, boolean>> | null | undefined,
  team: Readonly<Record<string, boolean>> | null | undefined,
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const source of [device, team]) if (source) for (const [k, v] of Object.entries(source)) out[canonicalRibbonKey(k)] = v === true;
  return out;
}

export function applyTeamToLayout(
  current: Record<string, unknown>,
  team: SidebarSnapshot,
  options: { readonly preserveOwnSizes?: boolean; readonly preserveKeptCoreTabs?: boolean; readonly keptCoreTabs?: readonly string[]; readonly ownTabs?: readonly string[] } = {},
): Record<string, unknown> {
  const preserveSizes = options.preserveOwnSizes !== false;
  const own = options.ownTabs ?? [];
  const keepTypes = uniqueStrings(options.preserveKeptCoreTabs !== false ? [...own, ...CLOSED_BY_DEFAULT, ...(options.keptCoreTabs ?? [])] : own);
  const next: Record<string, unknown> = { ...current };
  for (const side of ["left", "right"] as const) {
    const own = isObj(current[side]) ? current[side] : {};
    let candidate: unknown = clone(team[side]);
    if (side === "right") candidate = mergeDeviceTabs(candidate, own, keepTypes);
    if (preserveSizes && isObj(candidate)) {
      candidate = keepOwnSizes(candidate, own);
      if (own.width !== undefined) (candidate as Record<string, unknown>).width = own.width;
      if (own.collapsed !== undefined) (candidate as Record<string, unknown>).collapsed = own.collapsed;
      else delete (candidate as Record<string, unknown>).collapsed;
    }
    next[side] = candidate;
  }
  const ownRibbon = isObj(current["left-ribbon"]) && isObj(current["left-ribbon"].hiddenItems) ? current["left-ribbon"].hiddenItems as Record<string, boolean> : undefined;
  next["left-ribbon"] = { ...(isObj(current["left-ribbon"]) ? current["left-ribbon"] : {}), hiddenItems: mergeRibbonHidden(ownRibbon, team.ribbonHidden) };
  return next;
}

export const restoreExactSidebars = (current: Record<string, unknown>, backup: SidebarSnapshot): Record<string, unknown> => ({
  ...current, left: clone(backup.left), right: clone(backup.right),
  "left-ribbon": { ...(isObj(current["left-ribbon"]) ? current["left-ribbon"] : {}), hiddenItems: clone(backup.ribbonHidden) },
});

export const closedCoreTabs = (keptCoreTabs: readonly string[], closed: readonly string[] = CLOSED_BY_DEFAULT): string[] => {
  const kept = new Set(keptCoreTabs);
  return closed.filter(type => !kept.has(type));
};

export function refusesSideLeaf(type: string, side: string, options: unknown, keptCoreTabs: readonly string[], closed: readonly string[] = CLOSED_BY_DEFAULT): boolean {
  if (side !== "right" || !closedCoreTabs(keptCoreTabs, closed).includes(type)) return false;
  const { active = false, reveal = true, state } = isObj(options) ? options : {};
  return !active && reveal === false && state === undefined;
}

export const keptAfterActive = (keptCoreTabs: readonly string[], type: string, inRight: boolean, closed: readonly string[] = CLOSED_BY_DEFAULT): string[] => {
  const kept = uniqueStrings(keptCoreTabs);
  return inRight && closed.includes(type) && !kept.includes(type) ? [...kept, type] : kept;
};

export const keptAfterLayout = (keptCoreTabs: readonly string[], rightTypes: readonly string[]): string[] => {
  const present = new Set(rightTypes);
  return uniqueStrings(keptCoreTabs).filter(type => present.has(type));
};

export function planDefaultRightTab(
  names: readonly string[], seededRightTabs: readonly string[], rightTypes: readonly string[], otherTypes: readonly string[] = [],
): { readonly closeIndices: readonly number[]; readonly seed: "done" | "mark" | "add" } {
  const matches = (type: string) => names.includes(type);
  const found = rightTypes.flatMap((type, index) => matches(type) ? [index] : []);
  const present = found.length > 0 || otherTypes.some(matches);
  return { closeIndices: found.slice(1), seed: seededRightTabs.some(matches) ? "done" : present ? "mark" : "add" };
}

export function validStartupEntry(entry: StartupEntry): boolean {
  if (!["tab", "left", "right"].includes(entry.place)) return false;
  if (entry.kind === "view") return /^[A-Za-z0-9._-]{1,100}$/.test(entry.target);
  return entry.target.length > 0 && entry.target.length <= 500 && !entry.target.startsWith("/") && !entry.target.split("/").includes("..");
}

/** The entries of a list for the team: without the notes that it may not see, and views without the page they showed. */
export function startupForTeam(entries: readonly StartupEntry[], isShared: (path: string) => boolean): { readonly kept: readonly StartupEntry[]; readonly leftOut: readonly number[] } {
  const leftOut = entries.flatMap((entry, index) => entry.kind === "note" && !isShared(entry.target) ? [index + 1] : []);
  const kept = entries.filter((_, index) => !leftOut.includes(index + 1)).map(({ state, ...entry }): StartupEntry => {
    const inner = isObj(state) ? stripPage(state).value as Record<string, unknown> : {};
    return Object.keys(inner).length ? { ...entry, state: inner as NonNullable<StartupEntry["state"]> } : entry;
  });
  return { kept, leftOut };
}

export function sanitizeTabPaths(
  paths: readonly string[], active: string | null, isPrivate: (path: string) => boolean, maxTabs = 40,
): { readonly paths: readonly string[]; readonly active: string | null } {
  const kept: string[] = [], seen = new Set<string>();
  for (const path of paths) {
    if (!path || seen.has(path) || isPrivate(path)) continue;
    seen.add(path);
    kept.push(path);
    if (kept.length >= maxTabs) break;
  }
  return { paths: kept, active: active && seen.has(active) ? active : (kept[0] ?? null) };
}
