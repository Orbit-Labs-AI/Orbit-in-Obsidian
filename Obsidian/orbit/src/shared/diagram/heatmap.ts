import { SVG_NS, escapeXml } from "./svg.ts";

export type HeatmapColorScheme = "sequential" | "diverging" | "risk";
export interface HeatmapRow { readonly label: string; readonly values: readonly (number | null)[] }
export interface HeatmapModel {
  readonly title: string; readonly accTitle: string; readonly accDescr: string;
  readonly columns: readonly string[]; readonly rows: readonly HeatmapRow[];
  readonly scale: readonly [number, number] | null; readonly colors: HeatmapColorScheme;
  readonly center: number | null; readonly values: boolean | null; readonly unit: string;
}
export interface RgbColor { readonly r: number; readonly g: number; readonly b: number; readonly a: number }
export interface HeatmapThemeInput {
  readonly dark: boolean; readonly bg: string | RgbColor; readonly text: string | RgbColor;
  readonly muted: string | RgbColor; readonly faint: string | RgbColor; readonly accent: string | RgbColor; readonly font: string;
}
export interface HeatmapPalette {
  readonly dark: boolean; readonly bg: string; readonly ink: string; readonly ink2: string; readonly ink3: string; readonly font: string;
  readonly sequential: readonly string[]; readonly diverging: readonly string[]; readonly risk: readonly string[];
}
export interface RenderHeatmapOptions {
  readonly theme?: "light" | "dark" | "print"; readonly palette?: HeatmapPalette;
  readonly width?: number; readonly idPrefix?: string; readonly measureText?: (text: string, font: string) => number;
}
export interface RenderedSvg { readonly svg: string; readonly width: number; readonly height: number }

export class HeatmapParseError extends Error {
  readonly line: number; readonly column: number; readonly reason: string;
  constructor(line: number, column: number, reason: string) {
    super(`L${line}:${column}: ${reason}`);
    this.name = "HeatmapParseError"; this.line = line; this.column = column; this.reason = reason;
  }
}

const SEQ = { light: ["#e8f1fd", "#9ec5f4", "#5598e7", "#256abf", "#0d366b"], dark: ["#1d2a3d", "#1c5cab", "#2a78d6", "#6da7ec", "#cde2fb"] } as const;
const DIV = { light: ["#1c5cab", "#86b6ef", "#f0efec", "#f0a29f", "#b8332f"], dark: ["#6da7ec", "#235089", "#383835", "#8c3634", "#ef8a87"] } as const;
const RISK: readonly (readonly [string, number, number])[] = [["#0ca30c", 0.35, 0.28], ["#fab219", 0.45, 0.5], ["#ec835a", 0.55, 0.62], ["#d03b3b", 0.7, 0.72]];
const NUM = "-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)";
const NUM_RE = new RegExp(`^${NUM}$`), SCALE_RE = new RegExp(`^(${NUM})\\s*-->\\s*(${NUM})$`);
const FRONT_MATTER_RE = /^-{3}\s*[\n\r][\s\S]*?[\n\r]-{3}\s*[\n\r]+/;
const COS40 = Math.cos((Math.PI * 2) / 9), SIN40 = Math.sin((Math.PI * 2) / 9);

export const DEFAULT_LIGHT_THEME: HeatmapThemeInput = { dark: false, bg: "#ffffff", text: "#222222", muted: "#5c5c5c", faint: "#ababab", accent: "#7852ee", font: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" };
export const DEFAULT_DARK_THEME: HeatmapThemeInput = { dark: true, bg: "#1e1e1e", text: "#dadada", muted: "#b3b3b3", faint: "#666666", accent: "#7852ee", font: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" };
export const PRINT_THEME: HeatmapThemeInput = { dark: false, bg: "#ffffff", text: "#111111", muted: "#444444", faint: "#777777", accent: "#256abf", font: "'PingFang SC', 'Noto Sans CJK SC', -apple-system, sans-serif" };

const toHex = ({ r, g, b }: Pick<RgbColor, "r" | "g" | "b">): string => "#" + [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

export function parseColor(css: string): RgbColor {
  const str = String(css || "").trim(), hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(str);
  if (hex) {
    const raw = hex[1]!, num = Number.parseInt(raw.length === 3 ? raw.replace(/./g, "$&$&") : raw, 16);
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255, a: 1 };
  }
  const srgb = /^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.e-]+))?\s*\)$/i.exec(str);
  if (srgb) return { r: Number(srgb[1]) * 255, g: Number(srgb[2]) * 255, b: Number(srgb[3]) * 255, a: srgb[4] === undefined ? 1 : Number(srgb[4]) };
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(str);
  if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: rgb[4] ? (rgb[4].endsWith("%") ? Number.parseFloat(rgb[4]) / 100 : Number.parseFloat(rgb[4])) : 1 };
  return { r: 0, g: 0, b: 0, a: 1 };
}

const rgbOf = (c: string | RgbColor): RgbColor => (typeof c === "string" ? parseColor(c) : c);
export function mixHex(a: string | RgbColor, b: string | RgbColor, t: number): string {
  const x = rgbOf(a), y = rgbOf(b), k = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  return toHex({ r: x.r + (y.r - x.r) * k, g: x.g + (y.g - x.g) * k, b: x.b + (y.b - x.b) * k });
}
const flatten = (c: string | RgbColor, bg: string): string => { const r = rgbOf(c); return mixHex(bg, r, r.a ?? 1); };
export function inkOn(fill: string | RgbColor, dark: string, light: string): string {
  const lin = (v: number) => (v / 255 <= 0.04045 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const lum = (c: string | RgbColor) => { const { r, g, b } = rgbOf(c); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
  const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const f = lum(fill);
  return ratio(f, lum(dark)) >= ratio(f, lum(light)) ? dark : light;
}
export function ramp(stops: readonly string[], t: number): string {
  const s = (Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(s));
  return mixHex(stops[i]!, stops[i + 1]!, s - i);
}
export function buildHeatmapPalette(theme: HeatmapThemeInput): HeatmapPalette {
  const dark = Boolean(theme.dark), mode = dark ? "dark" : "light", bg = toHex(rgbOf(theme.bg));
  return {
    dark, bg, ink: flatten(theme.text, bg), ink2: flatten(theme.muted, bg), ink3: flatten(theme.faint, bg), font: theme.font || "sans-serif",
    sequential: SEQ[mode], diverging: DIV[mode], risk: RISK.map(([c, d, l]) => mixHex(bg, c, dark ? d : l)),
  };
}

const unquote = (raw: string): string => { const t = String(raw ?? "").trim(); return t.length > 1 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t; };

export function detectHeatmapSource(text: string): { readonly body: string; readonly title: string; readonly lineOffset: number } | null {
  const raw = String(text ?? ""), head = FRONT_MATTER_RE.exec(raw), body = head ? raw.slice(head[0].length) : raw;
  const first = body.split(/\r?\n/).find(l => l.trim() && !/^\s*%%/.test(l));
  if (!first || !/^\s*heatmap\b/i.test(first)) return null;
  const titleMatch = head ? /^\s*title\s*:\s*(.+?)\s*$/m.exec(head[0]) : null;
  return { body, title: titleMatch?.[1] ? unquote(titleMatch[1]) : "", lineOffset: head ? head[0].split(/\r?\n/).length - 1 : 0 };
}

function stripComment(str: string): string {
  let q = false;
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === '"') q = !q;
    else if (!q && str[i] === "%" && str[i + 1] === "%") return str.slice(0, i).trim();
  }
  return str.trim();
}

function splitList(body: string, line: number, colStart: number): string[] {
  if (!String(body || "").trim()) return [];
  const out: string[] = [];
  let cur = "", q = false, any = false, qPos = colStart;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (ch === '"') { if (!q) qPos = colStart + i; q = !q; any = true; }
    else if (ch === "," && !q) { out.push((any ? cur : cur.trim()).replace(/\s+$/, "")); cur = ""; any = false; }
    else if (q || any || cur || !/\s/.test(ch)) cur += ch;
  }
  if (q) throw new HeatmapParseError(line, qPos, "unclosed quote");
  out.push((any ? cur : cur.trim()).replace(/\s+$/, ""));
  return out;
}

export function parseHeatmap(text: string, options: { readonly requireHeader?: boolean } = {}): HeatmapModel {
  const req = options.requireHeader ?? true, rawIn = String(text ?? ""), head = FRONT_MATTER_RE.exec(rawIn);
  const body = head ? rawIn.slice(head[0].length) : rawIn, lineOffset = head ? head[0].split(/\r?\n/).length - 1 : 0;
  const headTitle = head ? /^\s*title\s*:\s*(.+?)\s*$/m.exec(head[0])?.[1] : undefined;
  let title = headTitle ? unquote(headTitle) : "", accTitle = "", accDescr = "", columns: string[] | null = null;
  let scale: readonly [number, number] | null = null, colors: HeatmapColorScheme = "sequential", center: number | null = null, values: boolean | null = null, unit = "";
  const rows: { readonly label: string; readonly values: readonly (number | null)[]; readonly line: number }[] = [];
  let started = !req, lastLine = lineOffset + 1;

  const rawLines = body.split(/\r?\n/);
  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const raw = rawLines[idx]!, n = lineOffset + idx + 1, indent = raw.search(/\S/), col = indent >= 0 ? indent + 1 : 1, line = stripComment(raw);
    if (!line) continue;
    lastLine = n;
    if (!started) { if (!/^heatmap\b/i.test(line)) throw new HeatmapParseError(n, col, 'expected "heatmap" header'); started = true; continue; }
    if (/^heatmap\b/i.test(line) && !columns && !rows.length && !req) continue;
    const cm = /^columns(?:\s*:\s*|\s*)\[(.*)\]$/i.exec(line);
    if (cm) {
      const bc = col + line.indexOf("[") + 1, parsed = splitList(cm[1]!, n, bc);
      if (!parsed.length || parsed.some(c => !c.trim())) throw new HeatmapParseError(n, bc, "empty column name");
      columns = parsed;
      continue;
    }
    const dir = /^(title|unit|colors|center|values|scale|accTitle|accDescr)(?:\s*[:：]\s*|\s+)(.+)$/i.exec(line);
    if (dir) {
      const k = dir[1]!.toLowerCase(), val = dir[2]!.trim(), vc = col + line.indexOf(val);
      if (k === "title") { title = unquote(val); continue; }
      if (k === "unit") { unit = unquote(val); continue; }
      if (k === "acctitle") { accTitle = val; continue; }
      if (k === "accdescr") { accDescr = val; continue; }
      if (k === "scale") { const sm = SCALE_RE.exec(val); if (!sm) throw new HeatmapParseError(n, vc, `invalid scale "${val}"`); scale = [Number(sm[1]), Number(sm[2])]; continue; }
      if (k === "colors") { if (!/^(sequential|diverging|risk)$/i.test(val)) throw new HeatmapParseError(n, vc, `unknown colors "${val}"`); colors = val.toLowerCase() as HeatmapColorScheme; continue; }
      if (k === "center") { if (!NUM_RE.test(val)) throw new HeatmapParseError(n, vc, `invalid center "${val}"`); center = Number(val); continue; }
      if (k === "values") { if (!/^(on|off)$/i.test(val)) throw new HeatmapParseError(n, vc, `invalid values "${val}"`); values = val.toLowerCase() === "on"; continue; }
    }
    const rm = /^row\s+(?:"([^"]*)"|([^"[\]]+?))\s*\[(.*)\]$/i.exec(line), label = rm ? (rm[1] ?? rm[2]!.trim()) : null;
    if (!rm || (rm[1] === undefined && !label)) throw new HeatmapParseError(n, col, `cannot read "${line}"`);
    const bc = col + line.indexOf("[") + 1;
    const parsedVals = splitList(rm[3]!, n, bc).map(item => {
      if (!item || item === "-") return null;
      const num = Number(item);
      if (!Number.isFinite(num)) throw new HeatmapParseError(n, bc, `"${item}" is not a number`);
      return num;
    });
    rows.push({ label: label ?? "", values: parsedVals, line: n });
  }

  if (!columns?.length) throw new HeatmapParseError(lastLine, 1, "missing columns");
  if (!rows.length) throw new HeatmapParseError(lastLine, 1, "missing rows");
  for (const row of rows) if (row.values.length !== columns.length) throw new HeatmapParseError(row.line, 1, `row "${row.label}" length mismatch`);
  return { title, accTitle, accDescr, columns, rows: rows.map(({ label, values: v }) => ({ label, values: v })), scale, colors, center, values, unit };
}

const quoteVal = (v: string): string => (/[\s,\[\]"%]/.test(v) ? `"${v.replaceAll('"', "")}"` : v);

export function formatHeatmap(model: HeatmapModel): string {
  const out = ["heatmap"];
  if (model.title) out.push(`  title "${model.title}"`);
  if (model.accTitle) out.push(`  accTitle: ${model.accTitle}`);
  if (model.accDescr) out.push(`  accDescr: ${model.accDescr}`);
  out.push(`  columns [${model.columns.map(quoteVal).join(", ")}]`);
  for (const r of model.rows) out.push(`  row ${quoteVal(r.label)} [${r.values.map(v => (v === null ? "-" : String(v))).join(", ")}]`);
  if (model.scale) out.push(`  scale ${model.scale[0]} --> ${model.scale[1]}`);
  if (model.colors !== "sequential") out.push(`  colors ${model.colors}`);
  if (model.center !== null) out.push(`  center ${model.center}`);
  if (model.values !== null) out.push(`  values ${model.values ? "on" : "off"}`);
  if (model.unit) out.push(`  unit "${model.unit}"`);
  return out.join("\n");
}

function estimateWidth(text: string, font: string): number {
  const px = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 13);
  let w = 0;
  for (const ch of text) w += (ch.codePointAt(0) ?? 0) > 0x2e80 ? px : px * 0.56;
  return w;
}

function fitLabel(text: string, font: string, maxW: number, measure: (s: string, f: string) => number): string {
  if (measure(text, font) <= maxW) return text;
  let lo = 1, hi = Math.max(1, text.length - 1), best = text[0] ?? "";
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1, cand = text.slice(0, mid);
    if (measure(`${cand}…`, font) <= maxW) { best = cand; lo = mid + 1; } else hi = mid - 1;
  }
  return `${best}…`;
}

const fmtNum = (v: number | null): string => (v === null ? "–" : v && (Math.abs(v) >= 1e5 || Math.abs(v) < 0.01) ? v.toExponential(1) : String(Math.round(v * 100) / 100));

export function renderHeatmapSvg(model: HeatmapModel, options: RenderHeatmapOptions = {}): RenderedSvg {
  const themeInput = options.theme === "dark" ? DEFAULT_DARK_THEME : options.theme === "print" ? PRINT_THEME : DEFAULT_LIGHT_THEME;
  const palette = options.palette ?? buildHeatmapPalette(themeInput);
  const width = Math.max(200, Math.round(options.width ?? 640)), id = options.idPrefix ?? "orbit-heatmap", measure = options.measureText ?? estimateWidth;
  const font = palette.font, labelFont = `13px ${font}`, smallFont = `12px ${font}`, cols = model.columns.length;
  let lo = Infinity, hi = -Infinity;
  for (const r of model.rows) for (const v of r.values) if (v !== null) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const empty = lo > hi;
  if (model.scale) [lo, hi] = model.scale;
  else if (empty) [lo, hi] = [0, 1];
  if (!model.scale && lo > 0 && model.colors !== "diverging") lo = 0;
  if (hi === lo) hi = lo + 1;

  const center = model.colors === "diverging" ? (model.center ?? (Math.min(lo, hi) < 0 && Math.max(lo, hi) > 0 ? 0 : (lo + hi) / 2)) : null;
  const stops = palette[model.colors];
  const pos = (v: number): number => {
    if (center === null) { const span = hi - lo; return Number.isFinite(span) ? (v - lo) / span : (v >= 0) === (hi >= lo) ? 1 : 0; }
    if (v === center) return 0.5;
    const low = hi >= lo ? v < center : v > center, span = (low ? lo : hi) - center;
    if (!Number.isFinite(span)) return low ? 0 : 1;
    return Math.abs(span) < 1e-9 ? (low ? 0 : 1) : 0.5 * (1 + ((low ? -1 : 1) * (v - center)) / span);
  };

  const maxOf = (arr: readonly number[]) => arr.reduce((a, b) => (b > a ? b : a), -Infinity);
  const rowW = Math.min(width * 0.38, maxOf(model.rows.map(r => measure(r.label, labelFont))) + 12);
  const cellW = Math.max(22, Math.min(92, (width - rowW - 4) / cols)), cellH = Math.round(Math.max(26, Math.min(40, cellW * 0.62))), gridW = cellW * cols;
  const colMax = maxOf(model.columns.map(c => measure(c, smallFont))), rotated = colMax > cellW - 6;
  const headH = rotated ? Math.ceil(Math.min(140, Math.max(22, colMax * SIN40 + 20))) : 22;
  const colLabels = model.columns.map(c => (rotated ? fitLabel(c, smallFont, Math.max(24, (headH - 20) / SIN40), measure) : c));
  const edges = colLabels.map((lbl, i) => { const w = measure(lbl, smallFont), x = rowW + cellW * (i + 0.5); return rotated ? x + w * COS40 + 12 : x + w / 2 + 4; });
  const top = (model.title ? 30 : 0) + headH, legY = top + cellH * model.rows.length + 16;
  const totW = Math.ceil(Math.max(rowW + gridW, maxOf(edges), 220)), totH = Math.ceil(legY + 34);
  const showValues = model.values ?? (cellW >= 30 && cols <= 16);

  const label = model.accTitle || model.title, gid = `${id}-heat`;
  const parts: string[] = [
    `<svg xmlns="${SVG_NS}" id="${escapeXml(id)}" class="pele orbit-heatmap-chart" role="img"${label ? ` aria-label="${escapeXml(label)}"` : ""} viewBox="0 0 ${totW} ${totH}" width="${totW}" height="${totH}">`,
    ...(model.accDescr ? [`<desc>${escapeXml(model.accDescr)}</desc>`] : []),
    `<defs><linearGradient id="${escapeXml(gid)}" x1="0" x2="1" y1="0" y2="0">${Array.from({ length: 9 }, (_, i) => `<stop offset="${i / 8}" stop-color="${ramp(stops, i / 8)}"/>`).join("")}</linearGradient></defs>`,
    `<g class="orbit-heatmap" font-family="${escapeXml(font)}">`,
  ];
  if (model.title) parts.push(`<text x="${totW / 2}" y="18" font-size="15" font-weight="600" fill="${palette.ink}" text-anchor="middle" class="orbit-heatmap-title">${escapeXml(model.title)}</text>`);
  model.columns.forEach((col, i) => {
    const x = rowW + cellW * (i + 0.5), shown = colLabels[i]!, tip = shown !== col ? `<title>${escapeXml(col)}</title>` : "";
    parts.push(`<text x="${x}" y="${top - (rotated ? 6 : 7)}" font-size="12" fill="${palette.ink2}" text-anchor="${rotated ? "start" : "middle"}" class="orbit-heatmap-column"${rotated ? ` transform="rotate(-40 ${x} ${top - 6})"` : ""}>${escapeXml(shown)}${tip}</text>`);
  });
  model.rows.forEach((row, r) => {
    const y = top + cellH * r, cy = y + cellH / 2, shown = fitLabel(row.label, labelFont, rowW - 12, measure);
    parts.push(`<text x="${rowW - 10}" y="${cy}" font-size="13" fill="${palette.ink}" text-anchor="end" dominant-baseline="central" class="orbit-heatmap-row">${escapeXml(shown)}${shown !== row.label ? `<title>${escapeXml(row.label)}</title>` : ""}</text>`);
    row.values.forEach((val, c) => {
      const x = rowW + cellW * c, fill = val === null ? mixHex(palette.bg, palette.ink, 0.04) : ramp(stops, pos(val));
      const tip = `${row.label} · ${model.columns[c]!}: ${fmtNum(val)}${val === null || !model.unit ? "" : ` ${model.unit}`}`;
      parts.push(`<rect x="${x + 1}" y="${y + 1}" width="${cellW - 2}" height="${cellH - 2}" rx="3" fill="${fill}" class="orbit-heatmap-cell"><title>${escapeXml(tip)}</title></rect>`);
      if (showValues || val === null) {
        const ink = val === null ? palette.ink3 : inkOn(fill, palette.dark ? "#111111" : palette.ink, "#ffffff");
        parts.push(`<text x="${x + cellW / 2}" y="${cy}" font-size="12" fill="${ink}" text-anchor="middle" dominant-baseline="central" font-variant-numeric="tabular-nums" class="orbit-heatmap-value">${escapeXml(fmtNum(val))}</text>`);
      }
    });
  });
  const lw = Math.min(180, gridW), lx = rowW + gridW - lw, unitSuffix = model.unit ? ` ${model.unit}` : "";
  const endTxt = (v: number) => (empty && !model.scale ? "–" : fmtNum(v) + unitSuffix);
  parts.push(`<rect x="${lx}" y="${legY}" width="${lw}" height="8" rx="4" fill="url(#${escapeXml(gid)})" class="orbit-heatmap-legend"/>`);
  const ticks: (readonly [number, string, string])[] = [[lx, "start", endTxt(lo)], [lx + lw, "end", endTxt(hi)]];
  if (center !== null && !(empty && !model.scale)) ticks.push([lx + lw / 2, "middle", fmtNum(center)]);
  for (const [x, anchor, t] of ticks) parts.push(`<text x="${x}" y="${legY + 24}" font-size="11.5" fill="${palette.ink2}" text-anchor="${anchor}">${escapeXml(t)}</text>`);
  parts.push("</g></svg>");
  return { svg: parts.join(""), width: totW, height: totH };
}
