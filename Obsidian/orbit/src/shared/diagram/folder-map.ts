import { SVG_NS, escapeXml } from "./svg.ts";
import { DEFAULT_DARK_THEME, DEFAULT_LIGHT_THEME, PRINT_THEME, buildHeatmapPalette, mixHex, type RenderedSvg } from "./heatmap.ts";

export type FolderAgentMode = "top" | "none" | "all";
export interface FolderMapOptions { readonly title: string; readonly root: string; readonly depth: number; readonly agent: FolderAgentMode }
export interface FolderNode { readonly path: string; readonly name: string; readonly children?: readonly FolderNode[] }
export interface FolderVaultLike { readonly name: string; readonly root: FolderNode | null; get(path: string): FolderNode | null }
export interface SplitViewLike {
  paneFolders?(): { readonly upper?: readonly string[]; readonly middle?: readonly string[]; readonly agent?: readonly string[] } | null;
  sectionOf?(path: string): string | null;
  kindOf?(path: string): string | null;
}
export interface FolderMapLabels { readonly upper: string; readonly middle: string; readonly agent: string }

export class FolderMapParseError extends Error {
  readonly line: number; readonly column: number; readonly reason: string;
  constructor(line: number, column: number, reason: string) {
    super(`L${line}:${column}: ${reason}`);
    this.name = "FolderMapParseError"; this.line = line; this.column = column; this.reason = reason;
  }
}

const AGENT_ROOTS = new Set(["archive", "attachments", "collaboration", "guides", "materials", "memory", "templates", "tools", "orbit"]);
const NEVER_MAPPED = new Set(["archive", "私有"]);
export const isAgentFolderPath = (path: string): boolean => AGENT_ROOTS.has(String(path ?? "").split("/")[0]?.toLowerCase() ?? "");
export const isNeverMappedPath = (path: string): boolean => {
  const parts = String(path ?? "").split("/").filter(Boolean);
  return parts.length > 0 && (parts.some(p => p.startsWith(".")) || NEVER_MAPPED.has(parts[0]!.toLowerCase()));
};

let cachedCollator: Intl.Collator | null = null;
const collator = () => (cachedCollator ??= new Intl.Collator("zh-CN", { numeric: true }));
const mapLabel = (name: string) => String(name).replace(/"/g, "'").replace(/</g, "?").replace(/>/g, "?").replace(/[\r\n]+/g, " ");
const isMappable = (f: FolderNode | null | undefined, top: FolderNode | null): f is FolderNode =>
  Boolean(f && Array.isArray(f.children) && f.name && !f.name.startsWith(".") && !f.path.split("/").some(p => p.startsWith(".")) && !((top?.children?.includes(f) || !f.path.includes("/")) && isNeverMappedPath(f.name)));

function scanFolderMap(src: string, strict: boolean, vault: FolderVaultLike | null): FolderMapOptions {
  let title = "", root = "", depth = Infinity, agent: FolderAgentMode = "top", rootFolder: FolderNode | null = null, noneLine = 0, noneCol = 1, sawContent = false;
  const fail = (line: number, col: number, msg: string) => { if (strict) throw new FolderMapParseError(line, col, msg); };
  const rawLines = String(src ?? "").split(/\r?\n/);
  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const raw = rawLines[idx]!;
    const n = idx + 1, indent = raw.search(/\S/), col = indent >= 0 ? indent + 1 : 1, line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("%%")) continue;
    if (!sawContent) {
      sawContent = true;
      const head = /^folders(?:\s*[:：]\s*(.*))?$/i.exec(line);
      if (head) { if (head[1]?.trim()) title = head[1].trim(); continue; }
    }
    const m = /^([a-z]+)\s*[:：=]\s*(.*?)\s*$/i.exec(line);
    if (!m) { fail(n, col, "bad key"); continue; }
    const key = m[1]!.toLowerCase(), val = m[2]!, vc = col + line.indexOf(val);
    if (key === "title") title = val;
    else if (key === "root") {
      const p = val.replace(/^\/+|\/+$/g, "");
      if (isNeverMappedPath(p)) fail(n, vc, `"${p}" never mapped`);
      if (strict && p && vault) {
        const target = vault.get(p);
        if (!target || !Array.isArray(target.children)) fail(n, vc, `"${p}" not found`);
        else if (isNeverMappedPath(target.path)) fail(n, vc, `"${p}" never mapped`);
        else rootFolder = target;
      }
      root = p;
    } else if (key === "depth") {
      const all = /^all$/i.test(val);
      if (!all && (!/^\d+$/.test(val) || Number(val) < 1 || Number(val) > 20)) fail(n, vc, "depth must be 1-20 or all");
      depth = all ? Infinity : Math.max(1, Math.min(20, Number(val) || 1));
    } else if (key === "agent") {
      if (!/^(top|none|all)$/i.test(val)) { fail(n, vc, "agent must be top, none, or all"); continue; }
      agent = val.toLowerCase() as FolderAgentMode;
      if (agent === "none") { noneLine = n; noneCol = vc; }
    } else if (key === "store" || key === "showstore") {
      const lower = val.toLowerCase();
      if (lower !== "true" && lower !== "false") { fail(n, vc, "store must be true or false"); continue; }
      agent = lower === "false" ? "none" : "top";
      if (agent === "none") { noneLine = n; noneCol = vc; }
    } else fail(n, col, `unknown key "${key}"`);
  }
  if (rootFolder && noneLine && isAgentFolderPath(rootFolder.path)) fail(noneLine, noneCol, "agent: none conflicts with agent root folder");
  return { title, root, depth, agent };
}

export const parseFolderMap = (src: string): FolderMapOptions => scanFolderMap(src, false, null);
export const validateFolderMap = (src: string, vault: FolderVaultLike | null = null): FolderMapOptions => scanFolderMap(src, true, vault);

export function formatFolderMap(opts: Partial<FolderMapOptions>): string {
  const lines = [opts.title ? `folders: ${opts.title}` : "folders"];
  if (opts.root) lines.push(`root: ${opts.root}`);
  if (opts.depth !== undefined && Number.isFinite(opts.depth)) lines.push(`depth: ${opts.depth}`);
  if (opts.agent && opts.agent !== "top") lines.push(`agent: ${opts.agent}`);
  return lines.join("\n");
}

export function findFolderByPath(root: FolderNode | null, path: string): FolderNode | null {
  let folder = root;
  for (const part of String(path || "").split("/").filter(Boolean)) {
    const next = (folder?.children ?? []).find(c => Array.isArray(c.children) && c.name.toLowerCase() === part.toLowerCase());
    if (!next) return null;
    folder = next;
  }
  return folder === root ? null : folder;
}

export function folderMapMermaid(vault: FolderVaultLike, opts: FolderMapOptions, split: SplitViewLike | null, labels: FolderMapLabels): string {
  const lines: string[] = opts.title ? ["---", `title: "${mapLabel(opts.title)}"`, "---", "flowchart LR"] : ["flowchart LR"];
  const edges: string[] = [], kinds: string[] = [], ids = new Map<string, string>(), top = vault.root, cmp = collator();
  let seq = 0;
  const idOf = (f: FolderNode) => { let id = ids.get(f.path); if (!id) { id = `f${seq++}`; ids.set(f.path, id); } return id; };
  const ask = <T>(fn: (() => T) | undefined): T | null => { try { return fn?.() ?? null; } catch { return null; } };
  const isAgent = (f: FolderNode) => { const s = ask(() => split?.sectionOf?.(f.path)); return s === "agent" ? true : s === "human" ? false : isAgentFolderPath(f.path); };
  const subs = (f: FolderNode) => (f.children ?? []).filter((c): c is FolderNode => isMappable(c, top)).sort((a, b) => cmp.compare(a.name, b.name));
  const draw = (f: FolderNode, level: number, indent: string, agent: boolean, limit: number) => {
    const node = idOf(f);
    lines.push(`${indent}${node}["${mapLabel(f.name)}"]`);
    if (ask(() => split?.kindOf?.(f.path))) kinds.push(node);
    if (level >= limit) return;
    for (const c of subs(f)) if (agent || !isAgent(c)) { draw(c, level + 1, indent, agent, limit); edges.push(`  ${node} --> ${idOf(c)}`); }
  };

  const start = opts.root ? vault.get(opts.root) : top;
  if (!start || !Array.isArray(start.children) || (start !== top && isNeverMappedPath(start.path))) return `flowchart LR\n  f0["${mapLabel(opts.root || vault.name)} ?"]`;
  const rootNode = idOf(start);
  lines.push(`  ${rootNode}["${mapLabel(start === top ? vault.name : start.name)}"]`);
  const panes = start === top ? ask(() => split?.paneFolders?.()) : null;
  const pick = (paths?: readonly string[]) => (paths ?? []).map(p => vault.get(p)).filter((f): f is FolderNode => isMappable(f, top));
  type Group = { readonly label: string; readonly folders: readonly FolderNode[]; readonly agent?: boolean; readonly limit?: number };
  const groups: Group[] = panes
    ? [{ label: labels.upper, folders: pick(panes.upper) }, { label: labels.middle, folders: pick(panes.middle) }, ...(opts.agent !== "none" ? [{ label: labels.agent, folders: pick(panes.agent), agent: true }] : [])]
    : start !== top && isAgent(start)
      ? [{ label: "", folders: opts.agent === "none" ? [] : subs(start), agent: true, limit: opts.agent === "top" ? 1 : opts.depth }]
      : [{ label: "", folders: start === top && opts.agent === "none" ? subs(start).filter(f => !isAgent(f)) : subs(start) }];

  groups.forEach((group, idx) => {
    if (!group.folders.length) return;
    if (group.label) lines.push(`  subgraph g${idx}["${mapLabel(group.label)}"]`);
    for (const f of group.folders) {
      const ag = Boolean(group.agent || (start === top && isAgent(f)));
      draw(f, 1, group.label ? "    " : "  ", ag, group.limit ?? (ag && opts.agent === "top" ? 1 : opts.depth));
      edges.push(`  ${rootNode} --> ${idOf(f)}`);
    }
    if (group.label) lines.push("  end");
  });
  lines.push(...edges);
  if (kinds.length) lines.push("  classDef orbitKind stroke-dasharray: 4 3", `  class ${kinds.join(",")} orbitKind`);
  return lines.join("\n");
}

export function renderFolderMapSvg(
  vault: FolderVaultLike,
  opts: FolderMapOptions,
  options: { readonly theme?: "light" | "dark" | "print"; readonly split?: SplitViewLike | null; readonly idPrefix?: string } = {},
): RenderedSvg {
  const palette = buildHeatmapPalette(options.theme === "dark" ? DEFAULT_DARK_THEME : options.theme === "print" ? PRINT_THEME : DEFAULT_LIGHT_THEME);
  const top = vault.root, start = opts.root ? vault.get(opts.root) : top, cmp = collator();
  const rows: { readonly label: string; readonly depth: number; readonly agent: boolean }[] = [];
  const isAgent = (f: FolderNode) => { const s = options.split?.sectionOf?.(f.path); return s === "agent" ? true : s === "human" ? false : isAgentFolderPath(f.path); };
  const subs = (f: FolderNode) => (f.children ?? []).filter((c): c is FolderNode => isMappable(c, top)).sort((a, b) => cmp.compare(a.name, b.name));

  if (!start || !Array.isArray(start.children) || (start !== top && isNeverMappedPath(start.path))) rows.push({ label: `${opts.root || vault.name} ?`, depth: 0, agent: false });
  else {
    rows.push({ label: start === top ? vault.name : start.name, depth: 0, agent: false });
    const walk = (f: FolderNode, level: number, agBranch: boolean, limit: number) => {
      if (level > limit) return;
      for (const c of subs(f)) {
        const ag = agBranch || isAgent(c);
        if (ag && opts.agent === "none") continue;
        rows.push({ label: c.name, depth: level, agent: ag });
        walk(c, level + 1, ag, ag && opts.agent === "top" ? 1 : limit);
      }
    };
    walk(start, 1, start !== top && isAgent(start), opts.depth);
  }

  const rowH = 28, indentPx = 22, padX = 16, titleH = opts.title ? 28 : 0;
  const width = Math.min(760, Math.ceil(rows.reduce((m, r) => Math.max(m, padX * 2 + r.depth * indentPx + Math.max(80, r.label.length * 10) + 28), 260)));
  const height = Math.max(64, titleH + rows.length * rowH + 16);
  const nodeFill = mixHex(palette.bg, palette.ink, palette.dark ? 0.08 : 0.04);
  const nodeBorder = mixHex(palette.bg, palette.ink, palette.dark ? 0.3 : 0.22);
  const lineStroke = mixHex(palette.bg, palette.ink, palette.dark ? 0.45 : 0.35);
  const parts = [
    `<svg xmlns="${SVG_NS}" id="${escapeXml(options.idPrefix ?? "orbit-folder-map")}" class="orbit-folder-map-svg" role="img" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="${palette.bg}"/><g font-family="${escapeXml(palette.font)}">`,
    ...(opts.title ? [`<text x="${padX}" y="22" font-size="14" font-weight="600" fill="${palette.ink}">${escapeXml(opts.title)}</text>`] : []),
  ];
  rows.forEach((row, i) => {
    const x = padX + row.depth * indentPx, y = titleH + 8 + i * rowH, boxW = Math.min(width - x - padX, Math.max(76, row.label.length * 9 + 24));
    if (row.depth > 0) parts.push(`<path d="M${padX + (row.depth - 1) * indentPx + 10} ${y - 6} V${y + 11} H${x}" fill="none" stroke="${lineStroke}" stroke-width="1.25"/>`);
    parts.push(`<rect x="${x}" y="${y}" width="${boxW}" height="22" rx="5" fill="${nodeFill}" stroke="${nodeBorder}"${row.agent ? ' stroke-dasharray="4 3"' : ""}/><text x="${x + 10}" y="${y + 15}" font-size="12.5" fill="${palette.ink}">${escapeXml(row.label)}</text>`);
  });
  parts.push("</g></svg>");
  return { svg: parts.join(""), width, height };
}
